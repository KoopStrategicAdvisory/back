'use strict';
const { getDb, withUser } = require('../db/client');
const tareas = require('./tareas');
const audiencias = require('./audiencias');

const BASE_SELECT = `
  SELECT ev.*, ur.nombre AS nombre_responsable, uc.nombre AS nombre_creador, ex.numero_de_expediente,
         COALESCE(
           (SELECT json_agg(ec.id_cliente) FROM evento_calendario_cliente ec WHERE ec.id_evento = ev.id),
           '[]'
         ) AS cliente_ids
  FROM evento_calendario ev
  LEFT JOIN users ur ON ur.id = ev.id_usuario_responsable
  LEFT JOIN users uc ON uc.id = ev.id_usuario_creador
  LEFT JOIN expediente ex ON ex.id = ev.id_expediente
`;

// Un evento es visible para un cliente si es para todos, si esta en la lista
// de clientes objetivo, o si cuelga de uno de sus propios expedientes.
function condicionVisibleParaCliente(idCliente, vals) {
  vals.push(idCliente);
  const nCliente = vals.length;
  vals.push(idCliente);
  const nBridge = vals.length;
  return `(
    ev.visible_todos_clientes = TRUE
    OR (ev.tipo <> 'recordatorio' AND EXISTS (SELECT 1 FROM expediente e WHERE e.id = ev.id_expediente AND e.id_cliente = $${nCliente}))
    OR EXISTS (SELECT 1 FROM evento_calendario_cliente ec WHERE ec.id_evento = ev.id AND ec.id_cliente = $${nBridge})
  )`;
}

async function findEventos({ fecha_desde, fecha_hasta, id_expediente, id_usuario_responsable, id_cliente, active = true } = {}) {
  const db = await getDb();
  const vals = [active];
  const conds = ['ev.active = $1'];
  if (fecha_desde)             { vals.push(fecha_desde);             conds.push(`ev.fecha >= $${vals.length}`); }
  if (fecha_hasta)             { vals.push(fecha_hasta);             conds.push(`ev.fecha <= $${vals.length}`); }
  if (id_expediente)           { vals.push(id_expediente);           conds.push(`ev.id_expediente = $${vals.length}`); }
  if (id_usuario_responsable)  { vals.push(id_usuario_responsable);  conds.push(`(ev.id_usuario_responsable = $${vals.length} OR ev.id_usuario_creador = $${vals.length})`); }
  if (id_cliente)              conds.push(condicionVisibleParaCliente(id_cliente, vals));
  const { rows } = await db.query(
    `${BASE_SELECT} WHERE ${conds.join(' AND ')} ORDER BY ev.fecha ASC, ev.hora ASC NULLS LAST`, vals
  );
  return rows;
}

async function findEventoById(id) {
  const db = await getDb();
  const { rows } = await db.query(`${BASE_SELECT} WHERE ev.id = $1`, [id]);
  return rows[0] ?? null;
}

async function reemplazarClientesObjetivo(tx, idEvento, clienteIds) {
  await tx.query(`DELETE FROM evento_calendario_cliente WHERE id_evento = $1`, [idEvento]);
  for (const idCliente of clienteIds ?? []) {
    await tx.query(
      `INSERT INTO evento_calendario_cliente (id_evento, id_cliente) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [idEvento, idCliente]
    );
  }
}

async function createEvento(data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO evento_calendario
        (tipo, titulo, descripcion, fecha, hora, duracion_minutos, id_expediente, id_usuario_responsable,
         id_usuario_creador, visible_todos_clientes, aviso_minutos_antes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      RETURNING *
    `, [
      data.tipo,
      data.titulo,
      data.descripcion ?? null,
      data.fecha,
      data.hora ?? null,
      data.duracion_minutos ?? null,
      data.id_expediente ?? null,
      data.id_usuario_responsable ?? null,
      userId,
      data.visible_todos_clientes ?? false,
      data.aviso_minutos_antes ?? null,
    ]);
    const evento = rows[0];
    if (!evento.visible_todos_clientes && data.clienteIds?.length) {
      await reemplazarClientesObjetivo(tx, evento.id, data.clienteIds);
    }
    return evento;
  });
}

async function updateEvento(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = [
      'tipo', 'titulo', 'descripcion', 'fecha', 'hora', 'duracion_minutos',
      'id_expediente', 'id_usuario_responsable', 'visible_todos_clientes', 'aviso_minutos_antes', 'active',
    ];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (entries.length) {
      const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
      const vals = entries.map(([, v]) => v);
      // Si cambia cuándo es el recordatorio (o con cuánta anticipación se avisa), el aviso vuelve a quedar pendiente.
      const reinicia = entries.some(([k]) => ['fecha', 'hora', 'aviso_minutos_antes'].includes(k)) ? ', aviso_enviado_at = NULL' : '';
      await tx.query(`UPDATE evento_calendario SET ${sets}${reinicia}, updated_at = now() WHERE id = $${vals.length + 1}`, [...vals, id]);
    }
    if (Object.prototype.hasOwnProperty.call(data, 'clienteIds')) {
      await reemplazarClientesObjetivo(tx, id, data.clienteIds);
    }
    const { rows } = await tx.query(`${BASE_SELECT} WHERE ev.id = $1`, [id]);
    return rows[0] ?? null;
  });
}

async function softDeleteEvento(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE evento_calendario SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// Agenda combinada: tareas (por fecha_limite), audiencias (por fecha_programada)
// y eventos de calendario, en un solo array plano con `tipo` para que el
// frontend pueda pintarlos todos en el mismo calendario sin pedir 3 cosas.
async function findAgenda({ fecha_desde, fecha_hasta, id_usuario, id_expediente, id_cliente, id_expediente_in: idExpedienteStaff } = {}) {
  let idExpedienteIn;
  if (id_cliente) {
    const db = await getDb();
    const { rows } = await db.query('SELECT id FROM expediente WHERE id_cliente = $1', [id_cliente]);
    idExpedienteIn = rows.map((r) => Number(r.id));
    if (idExpedienteIn.length === 0) {
      const eventos = await findEventos({ fecha_desde, fecha_hasta, id_cliente });
      return eventos.map(mapEvento);
    }
  }

  // Cliente: solo los expedientes suyos. Staff que no ve todos: solo los suyos.
  const filtroExpediente = id_cliente
    ? { id_expediente_in: idExpedienteIn }
    : { id_expediente, ...(idExpedienteStaff ? { id_expediente_in: idExpedienteStaff } : {}) };
  const filtroUsuarioTarea = id_cliente ? {} : { id_usuario_asignado: id_usuario };
  const filtroUsuarioAudiencia = id_cliente ? {} : { id_usuario_responsable: id_usuario };

  // Las tareas son trabajo interno: el cliente no las ve en su agenda.
  const [tareasRows, audienciasRows, eventosRows] = await Promise.all([
    id_cliente ? Promise.resolve([]) : tareas.findAll({ ...filtroExpediente, ...filtroUsuarioTarea, fecha_desde, fecha_hasta, limit: 500, excluir_completadas: true }),
    audiencias.findAll({ ...filtroExpediente, ...filtroUsuarioAudiencia, fecha_desde, fecha_hasta, limit: 500 }),
    findEventos({ fecha_desde, fecha_hasta, id_expediente, id_usuario_responsable: id_usuario, id_cliente }),
  ]);

  const eventosVisibles = idExpedienteStaff
    ? eventosRows.filter((ev) => !ev.id_expediente || idExpedienteStaff.map(Number).includes(Number(ev.id_expediente)))
    : eventosRows;
  const agenda = [
    ...tareasRows.map(mapTarea),
    ...audienciasRows.map((a) => mapAudiencia(a, { paraCliente: Boolean(id_cliente) })),
    ...eventosVisibles.map(mapEvento),
  ];
  agenda.sort((a, b) => ordKey(a) - ordKey(b));
  return agenda;
}

function mapTarea(t) {
  return {
    tipo: 'tarea', id: t.id, fecha: t.fecha_limite, titulo: t.titulo,
    id_expediente: t.id_expediente, numero_de_expediente: t.numero_de_expediente,
    id_usuario: t.id_usuario_asignado, nombre_usuario: t.nombre_asignado,
    estado: t.nombre_estado_tarea, raw: t,
    // Opcionales: una tarea sin hora es "de todo el día" en la agenda.
    hora: t.hora_limite ?? null, duracion_minutos: t.duracion_minutos ?? null,
  };
}

// Notas internas de la audiencia que el cliente no debe ver.
const CAMPOS_INTERNOS_AUDIENCIA = ['observaciones', 'asistentes'];

function mapAudiencia(a, { paraCliente = false } = {}) {
  if (paraCliente) {
    a = { ...a };
    for (const campo of CAMPOS_INTERNOS_AUDIENCIA) delete a[campo];
  }
  return {
    tipo: 'audiencia', id: a.id, fecha: a.fecha_programada, titulo: a.tipo_audiencia,
    id_expediente: a.id_expediente,
    id_usuario: a.id_usuario_responsable, nombre_usuario: a.nombre_responsable,
    estado: a.estado, raw: a,
  };
}

function mapEvento(ev) {
  return {
    tipo: ev.tipo, id: ev.id, fecha: ev.fecha, hora: ev.hora, duracion_minutos: ev.duracion_minutos,
    titulo: ev.titulo, descripcion: ev.descripcion,
    id_expediente: ev.id_expediente, numero_de_expediente: ev.numero_de_expediente,
    id_usuario: ev.id_usuario_responsable, nombre_usuario: ev.nombre_responsable,
    visible_todos_clientes: ev.visible_todos_clientes, cliente_ids: ev.cliente_ids,
    raw: ev,
  };
}

// Marca de tiempo comparable para ordenar la agenda cronológicamente: una
// audiencia ya trae hora real (timestamptz); un evento la trae aparte (fecha +
// hora, opcional); una tarea nunca tiene hora (solo fecha límite) — se ordena
// al inicio de su día. Antes se comparaba `fecha` como texto, lo que mezclaba
// mal fechas con y sin hora dentro del mismo día.
function ordKey(item) {
  if (item.tipo === 'audiencia') return new Date(item.fecha).getTime();
  const fechaBase = String(item.fecha).slice(0, 10);
  if (item.hora) return new Date(`${fechaBase}T${item.hora}`).getTime();
  return new Date(`${fechaBase}T00:00:00`).getTime();
}

// Recordatorios cuyo aviso por correo ya toca (y todavía no salió). La hora del recordatorio es la hora de
// Colombia; si no tiene hora, se toma como las 8:00 a. m. de ese día. Hasta 24 horas después de la hora del
// recordatorio todavía se envía (por si el servidor estuvo apagado); pasado eso ya no tiene sentido avisar.
async function findRecordatoriosPorAvisar() {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT ev.*, ex.numero_de_expediente, cl.nombre AS nombre_cliente
    FROM evento_calendario ev
    LEFT JOIN expediente ex ON ex.id = ev.id_expediente
    LEFT JOIN clientes cl ON cl.id = ex.id_cliente
    WHERE ev.active AND ev.tipo = 'recordatorio' AND ev.aviso_minutos_antes IS NOT NULL AND ev.aviso_enviado_at IS NULL
      AND ((ev.fecha + COALESCE(ev.hora, '08:00'::time)) AT TIME ZONE 'America/Bogota') - make_interval(mins => ev.aviso_minutos_antes) <= now()
      AND ((ev.fecha + COALESCE(ev.hora, '08:00'::time)) AT TIME ZONE 'America/Bogota') > now() - interval '24 hours'
    ORDER BY ev.fecha, ev.hora NULLS FIRST, ev.id
  `);
  return rows;
}

// "Reclama" el aviso: solo uno gana si dos revisiones coinciden, así nunca sale dos veces.
async function marcarAvisoEnviado(id) {
  const db = await getDb();
  const { rows } = await db.query('UPDATE evento_calendario SET aviso_enviado_at = now() WHERE id = $1 AND aviso_enviado_at IS NULL RETURNING id', [id]);
  return rows[0] ?? null;
}

// Si el correo no pudo salir, el aviso vuelve a quedar pendiente (se reintenta en la siguiente revisión).
async function liberarAviso(id) {
  const db = await getDb();
  await db.query('UPDATE evento_calendario SET aviso_enviado_at = NULL WHERE id = $1', [id]);
}

module.exports = {
  findRecordatoriosPorAvisar, marcarAvisoEnviado, liberarAviso,
  findEventos, findEventoById, createEvento, updateEvento, softDeleteEvento, findAgenda,
};
