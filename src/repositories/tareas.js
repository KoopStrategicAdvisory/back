'use strict';
const { getDb, withUser } = require('../db/client');
const AppError = require('../errors/AppError');

const BASE_SELECT = `
  SELECT t.*,
         p.nombre  AS nombre_prioridad,
         et.nombre AS nombre_estado_tarea,
         ua.nombre AS nombre_asignado,
         ua.email  AS email_asignado,
         uc.nombre AS nombre_creador,
         e.numero_de_expediente,
         (SELECT COUNT(*)::int FROM checklist_tarea c WHERE c.id_tarea = t.id AND c.active) AS checklist_total,
         (SELECT COUNT(*)::int FROM checklist_tarea c WHERE c.id_tarea = t.id AND c.active AND NOT c.completado) AS checklist_pendientes
  FROM tareas t
  LEFT JOIN prioridad p    ON p.id  = t.id_prioridad
  LEFT JOIN estado_tarea et ON et.id = t.id_estado_tarea
  LEFT JOIN users ua        ON ua.id = t.id_usuario_asignado
  LEFT JOIN users uc        ON uc.id = t.id_usuario_creador
  LEFT JOIN expediente e    ON e.id  = t.id_expediente
`;

// Filtros compartidos por findAll y count (antes count ignoraba varios: el total de la
// lista no coincidia con lo que se listaba).
//
// `alcance` = { ids_expediente, id_usuario }: lo que puede ver quien NO ve todos los
// expedientes = las tareas de sus expedientes MAS las que le asignaron a el, aunque
// sean de un expediente de otro colega (delegar una tarea tiene que funcionar).
function armarFiltros({
  active = true, id_expediente, id_expediente_etapa, id_expediente_in, alcance,
  id_usuario_asignado, id_estado_tarea, vencidas, fecha_desde, fecha_hasta, excluir_completadas,
} = {}) {
  const vals = [active];
  const conds = ['t.active = $1'];
  if (id_expediente)       { vals.push(id_expediente);       conds.push(`t.id_expediente = $${vals.length}`); }
  if (id_expediente_etapa) { vals.push(id_expediente_etapa); conds.push(`t.id_expediente_etapa = $${vals.length}`); }
  if (id_expediente_in)    { vals.push(id_expediente_in);    conds.push(`t.id_expediente = ANY($${vals.length}::bigint[])`); }
  if (alcance) {
    vals.push(alcance.ids_expediente ?? []);
    const iIds = vals.length;
    vals.push(alcance.id_usuario);
    conds.push(`(t.id_expediente = ANY($${iIds}::bigint[]) OR t.id_usuario_asignado = $${vals.length})`);
  }
  if (id_usuario_asignado) { vals.push(id_usuario_asignado); conds.push(`t.id_usuario_asignado = $${vals.length}`); }
  if (id_estado_tarea)     { vals.push(id_estado_tarea);     conds.push(`t.id_estado_tarea = $${vals.length}`); }
  if (fecha_desde)         { vals.push(fecha_desde);         conds.push(`t.fecha_limite >= $${vals.length}`); }
  if (fecha_hasta)         { vals.push(fecha_hasta);         conds.push(`t.fecha_limite <= $${vals.length}`); }
  // "Vencida" solo tiene sentido para una tarea que sigue abierta: una tarea Completada o
  // Cancelada con fecha_limite pasada no es una tarea vencida pendiente de atender.
  if (vencidas)            { conds.push(`t.fecha_limite < now() AND t.id_estado_tarea NOT IN (SELECT id FROM estado_tarea WHERE nombre IN ('Completada','Cancelada'))`); }
  // Agenda del dia/semana: es para lo que esta corriendo. Una tarea terminada
  // (Completada), descartada (Cancelada) o ya confirmada como realizada no es
  // algo pendiente por atender — se deja de mostrar ahi (sigue intacta en
  // Tareas/Kanban y en el historico).
  if (excluir_completadas) {
    conds.push(`t.id_estado_tarea NOT IN (SELECT id FROM estado_tarea WHERE nombre ILIKE '%complet%' OR nombre ILIKE '%cancel%')`);
    conds.push('t.fecha_confirmacion_realizada IS NULL');
  }
  return { vals, conds };
}

async function findAll({ limit = 20, offset = 0, ...filtros } = {}) {
  const db = await getDb();
  const { vals, conds } = armarFiltros(filtros);
  const { rows } = await db.query(
    `${BASE_SELECT} WHERE ${conds.join(' AND ')} ORDER BY t.fecha_limite ASC NULLS LAST LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
    [...vals, limit, offset]
  );
  return rows;
}

async function count(filtros = {}) {
  const db = await getDb();
  const { vals, conds } = armarFiltros(filtros);
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS total FROM tareas t WHERE ${conds.join(' AND ')}`, vals
  );
  return rows[0].total;
}

async function findById(id) {
  const db = await getDb();
  const { rows } = await db.query(`${BASE_SELECT} WHERE t.id = $1`, [id]);
  return rows[0] ?? null;
}

// Tareas con fecha límite entre hoy y dentro de `dias` días, sin terminar, con responsable y a las que
// todavía no se les avisó por correo para esa fecha límite (ver tareas-aviso-vencimiento.sql).
async function findPorVencerSinAviso(hoy, dias) {
  const db = await getDb();
  const { rows } = await db.query(`
    ${BASE_SELECT}
    WHERE t.active = TRUE
      AND t.id_usuario_asignado IS NOT NULL
      AND t.fecha_limite BETWEEN $1::date AND ($1::date + $2::int)
      AND t.fecha_confirmacion_realizada IS NULL
      AND t.id_estado_tarea NOT IN (SELECT id FROM estado_tarea WHERE nombre ILIKE '%complet%' OR nombre ILIKE '%cancel%' OR nombre ILIKE '%reasign%')
      AND t.aviso_vencimiento_para IS DISTINCT FROM t.fecha_limite
    ORDER BY t.fecha_limite ASC, t.id ASC
  `, [hoy, dias]);
  return rows;
}

async function marcarAvisoVencimiento(id) {
  const db = await getDb();
  await db.query('UPDATE tareas SET aviso_vencimiento_para = fecha_limite WHERE id = $1', [id]);
}

async function findMisTareas(id_usuario_asignado) {
  const db = await getDb();
  const { rows } = await db.query(`
    ${BASE_SELECT}
    WHERE t.id_usuario_asignado = $1 AND t.active = TRUE
    ORDER BY t.fecha_limite ASC NULLS LAST
  `, [id_usuario_asignado]);
  return rows;
}

async function findProximasVencer(diasAntes = 3, idCliente) {
  const db = await getDb();
  const vals = [diasAntes];
  const conds = [
    't.active = TRUE',
    `t.fecha_limite BETWEEN now() AND now() + ($1 || ' days')::INTERVAL`,
    `t.id_estado_tarea NOT IN (SELECT id FROM estado_tarea WHERE nombre ILIKE '%complet%')`,
  ];
  if (idCliente) { vals.push(idCliente); conds.push(`e.id_cliente = $${vals.length}`); }
  const { rows } = await db.query(`
    ${BASE_SELECT}
    WHERE ${conds.join(' AND ')}
    ORDER BY t.fecha_limite ASC
  `, vals);
  return rows;
}

// La fecha de cierre nunca se acepta directo del cliente (ver `update`): se deriva aqui
// mismo del nombre del estado, para que crear una tarea ya-completada quede consistente
// desde el arranque sin depender de un UPDATE posterior.
async function fechaCompletadoParaEstado(tx, idEstadoTarea) {
  if (!idEstadoTarea) return null;
  const { rows } = await tx.query('SELECT nombre FROM estado_tarea WHERE id = $1', [idEstadoTarea]);
  return /^completada$/i.test(rows[0]?.nombre || '') ? new Date() : null;
}

// Deja constancia en la auditoria general de que esta tarea quedo completada
// — quien y cuando — para el historial del expediente (ver
// features/expedientes/list-actividad.js) y la auditoria de admin/super_admin
// (ver features/auditoria). Se inserta con el mismo tx, nunca llamando a
// auditoria.record() (abriria su propia transaccion y con PGlite se traba:
// mismo motivo por el que expedientes.update hace su UPDATE de seguimiento
// directo con tx.query en vez de pasar por otro repositorio).
async function registrarCompletada(tx, tarea, userId, operacion) {
  await tx.query(
    `INSERT INTO auditoria (tabla, operacion, id_registro, id_usuario, datos_despues)
     VALUES ('tareas', $4, $1, $2, $3)`,
    [tarea.id, userId, JSON.stringify({ evento: 'completada', titulo: tarea.titulo, id_expediente: tarea.id_expediente }), operacion]
  );
}

async function create(data, userId) {
  return withUser(userId, async (tx) => {
    const fechaCompletado = await fechaCompletadoParaEstado(tx, data.id_estado_tarea);
    const { rows } = await tx.query(`
      INSERT INTO tareas
        (id_expediente, id_expediente_etapa, id_tarea_plantilla, titulo, descripcion,
         id_usuario_asignado, id_usuario_creador, id_prioridad, id_estado_tarea,
         origen, fecha_limite, es_hito_preclusivo, observaciones, fecha_completado,
         hora_limite, duracion_minutos)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *
    `, [
      data.id_expediente ?? null,
      data.id_expediente_etapa ?? null,
      data.id_tarea_plantilla ?? null,
      data.titulo,
      data.descripcion ?? null,
      data.id_usuario_asignado ?? null,
      userId,
      data.id_prioridad ?? null,
      data.id_estado_tarea ?? null,
      // origen es NOT NULL DEFAULT 'manual'; pasar NULL explicito viola la
      // restriccion en vez de dejar que aplique el default de la columna.
      data.origen ?? 'manual',
      data.fecha_limite ?? null,
      data.es_hito_preclusivo ?? false,
      data.observaciones ?? null,
      fechaCompletado,
      data.hora_limite ?? null,
      data.duracion_minutos ?? null,
    ]);
    const tarea = rows[0];
    if (fechaCompletado) await registrarCompletada(tx, tarea, userId, 'INSERT');
    return tarea;
  });
}

async function update(id, data, userId) {
  return withUser(userId, async (tx) => {
    // fecha_completado NO esta en la whitelist: se deriva siempre de id_estado_tarea aqui
    // mismo, nunca se acepta directo del cliente. Antes cada superficie de UI (toggle
    // rapido, drag&drop del kanban, formulario) mandaba solo uno de los dos campos y
    // podian quedar en desacuerdo entre si.
    const allowed = [
      'titulo','descripcion','id_usuario_asignado','id_prioridad','id_estado_tarea',
      'fecha_limite','hora_limite','duracion_minutos','es_hito_preclusivo','observaciones','active',
    ];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findById(id);
    const cambiaEstado = Object.prototype.hasOwnProperty.call(data, 'id_estado_tarea');
    // Se necesita el valor ANTERIOR para saber si esto es una tarea que RECIEN
    // queda completada (y no una que ya lo estaba, re-guardada sin cambios).
    const previa = cambiaEstado
      ? (await tx.query('SELECT fecha_completado FROM tareas WHERE id = $1', [id])).rows[0]
      : null;
    const vals = entries.map(([, v]) => v);
    let extra = '';
    let fechaCompletado;
    if (cambiaEstado) {
      fechaCompletado = await fechaCompletadoParaEstado(tx, data.id_estado_tarea);
      // Una tarea no se puede dar por terminada con ítems del checklist sin tachar.
      if (fechaCompletado && !previa?.fecha_completado) {
        const { rows: pend } = await tx.query(
          `SELECT COUNT(*)::int AS n FROM checklist_tarea WHERE id_tarea = $1 AND active AND NOT completado`,
          [id]
        );
        if (pend[0].n > 0) {
          throw new AppError(409, `No se puede completar la tarea: faltan ${pend[0].n} ${pend[0].n === 1 ? 'ítem' : 'ítems'} del checklist por tachar.`);
        }
      }
      vals.push(fechaCompletado);
      extra = `, fecha_completado = $${vals.length}`;
      // Reabrir una tarea (pasarla a un estado que no es Completada) deshace también la
      // confirmación de terminación: si no, quedaba "confirmada" pero abierta — oculta en la
      // lista de Tareas y fuera de lugar en el tablero.
      if (!fechaCompletado) extra += ', fecha_confirmacion_realizada = NULL, id_usuario_confirmo = NULL';
    }
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const { rows } = await tx.query(
      `UPDATE tareas SET ${sets}${extra}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    const tarea = rows[0] ?? null;
    if (tarea && cambiaEstado && fechaCompletado && !previa?.fecha_completado) {
      await registrarCompletada(tx, tarea, userId, 'UPDATE');
    }
    return tarea;
  });
}

async function softDelete(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE tareas SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    // Sin esto la tarjeta quedaba en el tablero como "Tarea #id": contaba para el limite de la
    // columna y no se podia abrir ni mover.
    if (rows[0]) {
      await tx.query('UPDATE tarea_kanban_position SET active = FALSE, updated_at = now() WHERE id_tarea = $1 AND active = TRUE', [id]);
    }
    return rows[0] ?? null;
  });
}

// "Confirmar terminación" (ver KanbanBoard.jsx): la tarea sigue Completada
// (eso no cambia), solo queda marcada como confirmada-realizada para que el
// front la saque de la vista normal de Tareas y la guarde en un histórico —
// sin depender de en qué tablero/columna de Kanban esté.
//
// Deja UN solo registro en auditoria (no un log que crezca con cada clic):
// quién y cuándo ya quedan en las columnas propias de auditoria
// (id_usuario/created_at); acá va la foto completa de la tarea en ese
// momento — qué se hizo, el expediente, si tenía término preclusivo, el
// checklist y los documentos que se le habían subido — para no tener que ir
// a buscar esos datos por separado despues si la tarea (o sus checks/adjuntos)
// cambian más adelante.
async function confirmarRealizada(id, userId) {
  return withUser(userId, async (tx) => {
    // Una tarea con ítems del checklist sin tachar no se puede dar por terminada.
    const { rows: pend } = await tx.query(
      `SELECT COUNT(*)::int AS n FROM checklist_tarea WHERE id_tarea = $1 AND active AND NOT completado`,
      [id]
    );
    if (pend[0].n > 0) {
      throw new AppError(409, `No se puede confirmar la terminación: faltan ${pend[0].n} ${pend[0].n === 1 ? 'ítem' : 'ítems'} del checklist por tachar.`);
    }
    // Confirmar terminación implica que la tarea está Completada. Antes solo se ponía la marca de
    // confirmación: si la tarjeta se arrastraba directo de "En curso" a "Tareas realizadas", la
    // tarea quedaba "En curso" por dentro y, al pasar la semana (cuando esa columna deja de
    // mostrarla), el tablero la volvía a poner sola en "En curso". Si ya estaba Completada, se
    // conserva su fecha de cierre original.
    const { rows: [previa] } = await tx.query('SELECT fecha_completado FROM tareas WHERE id = $1', [id]);
    if (!previa) return null;
    const { rows } = await tx.query(
      `UPDATE tareas SET fecha_confirmacion_realizada = now(), id_usuario_confirmo = $2, updated_at = now(),
              id_estado_tarea = COALESCE(
                (SELECT id FROM estado_tarea WHERE nombre ILIKE 'completada' ORDER BY id LIMIT 1),
                id_estado_tarea),
              fecha_completado = COALESCE(fecha_completado, now())
       WHERE id = $1 RETURNING *`,
      [id, userId]
    );
    const tarea = rows[0];
    if (!tarea) return null;
    if (!previa.fecha_completado && tarea.fecha_completado) {
      await registrarCompletada(tx, tarea, userId, 'UPDATE');
    }

    // tx.query directo (no tareas.findChecklist/colaboracion.findAdjuntos):
    // esas funciones abren su propia conexión con getDb(), y dentro de una
    // transacción PGlite solo admite una a la vez (deadlock) — mismo motivo
    // que el resto de este archivo usa siempre tx aquí adentro.
    const { rows: checklist } = await tx.query(
      `SELECT titulo, completado FROM checklist_tarea WHERE id_tarea = $1 AND active ORDER BY orden`,
      [id]
    );
    const { rows: documentos } = await tx.query(
      `SELECT nombre_archivo, id_documento_formal FROM adjunto_tarea
       WHERE tipo_entidad = 'tarea' AND id_tarea = $1 AND active`,
      [id]
    );

    await tx.query(
      `INSERT INTO auditoria (tabla, operacion, id_registro, id_usuario, datos_despues)
       VALUES ('tareas', 'UPDATE', $1, $2, $3)`,
      [id, userId, JSON.stringify({
        evento: 'confirmada_realizada',
        titulo: tarea.titulo,
        descripcion: tarea.descripcion,
        id_expediente: tarea.id_expediente,
        es_hito_preclusivo: tarea.es_hito_preclusivo,
        fecha_limite: tarea.fecha_limite,
        fecha_completado: tarea.fecha_completado,
        checklist,
        documentos,
      })]
    );
    return tarea;
  });
}

// ── Checklist ──────────────────────────────────────────────────────────────

async function findChecklist(id_tarea, { active = true } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT cl.*,
           uc.nombre AS nombre_asignado,
           us.nombre AS nombre_completado_por
    FROM checklist_tarea cl
    LEFT JOIN users uc ON uc.id = cl.id_usuario_asignado
    LEFT JOIN users us ON us.id = cl.id_usuario_completo
    WHERE cl.id_tarea = $1 AND cl.active = $2
    ORDER BY cl.orden NULLS LAST, cl.id
  `, [id_tarea, active]);
  return rows;
}

async function findChecklistById(id) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM checklist_tarea WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function createChecklistItem(data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO checklist_tarea
        (id_tarea, titulo, orden, id_usuario_asignado, fecha_limite)
      VALUES ($1,$2,
        -- Sin orden explicito se agrega al final: pasar NULL directo violaba el
        -- NOT NULL de la columna (el DEFAULT no aplica a un NULL explicito) y
        -- crear un item con solo el titulo devolvia 500.
        COALESCE($3, (SELECT COALESCE(MAX(orden), 0) + 1 FROM checklist_tarea WHERE id_tarea = $1)),
        $4,$5)
      RETURNING *
    `, [data.id_tarea, data.titulo, data.orden ?? null, data.id_usuario_asignado ?? null, data.fecha_limite ?? null]);
    return rows[0];
  });
}

async function updateChecklistItem(id, data, userId) {
  return withUser(userId, async (tx) => {
    const extra = data.completado && !data.id_usuario_completo
      ? `, id_usuario_completo = ${userId}, fecha_completado = now()`
      : data.completado === false ? `, id_usuario_completo = NULL, fecha_completado = NULL` : '';
    const allowed = ['titulo','orden','completado','id_usuario_asignado','fecha_limite'];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findChecklistById(id);
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    const { rows } = await tx.query(
      `UPDATE checklist_tarea SET ${sets}${extra}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    return rows[0] ?? null;
  });
}

async function softDeleteChecklistItem(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE checklist_tarea SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

module.exports = {
  findAll, count, findById, findMisTareas, findProximasVencer, findPorVencerSinAviso, marcarAvisoVencimiento,
  create, update, softDelete, confirmarRealizada,
  findChecklist, findChecklistById, createChecklistItem, updateChecklistItem, softDeleteChecklistItem,
};
