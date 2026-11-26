'use strict';
const { getDb, withUser } = require('../db/client');

// Estados que cierran el caso de verdad (no "en pausa" como Suspendido o
// Inactivo, sino un desenlace definitivo): al pasar a uno de estos, el
// expediente se retira solo de la consulta diaria — igual que si alguien lo
// hubiera retirado a mano desde Consultas (cierra el período de
// seguimiento_diario, no borra nada; se puede volver a agregar despues si
// hiciera falta). Nadie tiene que acordarse de hacerlo aparte.
const ESTADOS_QUE_RETIRAN_SEGUIMIENTO = ['Terminado por sentencia', 'Archivado', 'Ganado', 'Perdido'];
// Estados en los que el proceso ya terminó y no requiere revisión: es lo que oculta "Ocultar terminados" en las listas.
const ESTADOS_TERMINADOS = ['Terminado por sentencia', 'Archivado', 'Ganado', 'Perdido', 'Conciliado', 'Desistido'];
const condicionSinTerminados = (vals) => {
  vals.push(ESTADOS_TERMINADOS);
  return `NOT EXISTS (SELECT 1 FROM estado_proceso ept WHERE ept.id = e.id_estado_proceso AND ept.nombre = ANY($${vals.length}::text[]))`;
};

// Folios = suma de las paginas de los PDFs del expediente (documentos.num_paginas,
// se cuenta al subir cada PDF). pdfs_sin_contar son los PDFs anteriores a esa
// columna, que aun no se han contado.
const ES_PDF = "(d.mime_type = 'application/pdf' OR d.nombre_archivo ILIKE '%.pdf')";

const BASE_SELECT = `
  SELECT
    e.*,
    c.nombre                               AS nombre_cliente,
    COALESCE(e.contraparte, cp.nombre)     AS nombre_contraparte,
    ep.nombre                              AS nombre_estado_proceso,
    cu.calidad                             AS calidad_usuario,
    tp.nombre                              AS nombre_tipo_proceso,
    sp.nombre                              AS nombre_subtipo_proceso,
    pre.nombre                             AS nombre_tipo_pretension,
    u.nombre                               AS nombre_usuario,
    u.email                                AS email_usuario,
    (SELECT COUNT(*)::int FROM documentos d WHERE d.id_expediente = e.id AND d.active AND ${ES_PDF}) AS total_pdfs,
    (SELECT COALESCE(SUM(d.num_paginas), 0)::int FROM documentos d WHERE d.id_expediente = e.id AND d.active AND ${ES_PDF}) AS total_folios,
    (SELECT COUNT(*)::int FROM documentos d WHERE d.id_expediente = e.id AND d.active AND ${ES_PDF} AND d.num_paginas IS NULL) AS pdfs_sin_contar
  FROM expediente e
  LEFT JOIN clientes   c   ON c.id   = e.id_cliente
  LEFT JOIN contraparte cp ON cp.id  = e.id_contraparte
  LEFT JOIN estado_proceso ep ON ep.id = e.id_estado_proceso
  LEFT JOIN calidad_usuario cu ON cu.id = e.id_calidad_usuario
  LEFT JOIN tipo_proc_subtipo_proc_tipo_pre combo ON combo.id = e.id_tipo_proc_subtipo_proc_tipo_pre
  LEFT JOIN tipo_proceso    tp  ON tp.id  = combo.id_tipo_proceso
  LEFT JOIN subtipo_proceso sp  ON sp.id  = combo.id_subtipo_proceso
  LEFT JOIN tipo_pretension pre ON pre.id = combo.id_tipo_pretension
  LEFT JOIN users u ON u.id = e.id_usuario
`;

// Orden por el NÚMERO del expediente (KOOP-AÑO-SECUENCIA), no por el texto: así el 2 va antes que el 10.
// Sin `orden` se conserva el de siempre (los últimos creados primero).
function ordenSql(orden) {
  if (orden !== 'asc' && orden !== 'desc') return 'e.id DESC';
  const d = orden === 'asc' ? 'ASC' : 'DESC';
  return `NULLIF(substring(e.numero_de_expediente from '^KOOP-(\\d{4})-'), '')::int ${d} NULLS LAST,`
    + ` NULLIF(substring(e.numero_de_expediente from '-(\\d+)$'), '')::int ${d} NULLS LAST, e.id ${d}`;
}

async function findAll({
  active = true, id_usuario, id_cliente, id_estado_proceso, id_tipo_proceso,
  search, con_radicado = false, limit = 20, offset = 0, orden, ocultar_terminados = false,
} = {}) {
  const db  = await getDb();
  const vals = [active];
  const conds = ['e.active = $1'];
  if (con_radicado) conds.push("NULLIF(BTRIM(e.numero_radicado_despacho), '') IS NOT NULL");

  if (id_usuario)       { vals.push(id_usuario);       conds.push(`e.id_usuario = $${vals.length}`); }
  if (id_cliente)       { vals.push(id_cliente);       conds.push(`e.id_cliente = $${vals.length}`); }
  if (id_estado_proceso){ vals.push(id_estado_proceso); conds.push(`e.id_estado_proceso = $${vals.length}`); }
  if (id_tipo_proceso)  { vals.push(id_tipo_proceso);  conds.push(`combo.id_tipo_proceso = $${vals.length}`); }
  if (ocultar_terminados) conds.push(condicionSinTerminados(vals));
  if (search) {
    vals.push(`%${search}%`);
    const p = vals.length;
    conds.push(`(e.numero_de_expediente ILIKE $${p} OR e.numero_radicado_despacho ILIKE $${p} OR c.nombre ILIKE $${p} OR e.contraparte ILIKE $${p} OR cp.nombre ILIKE $${p} OR tp.nombre ILIKE $${p} OR sp.nombre ILIKE $${p} OR pre.nombre ILIKE $${p})`);
  }

  const { rows } = await db.query(
    `${BASE_SELECT} WHERE ${conds.join(' AND ')} ORDER BY ${ordenSql(orden)} LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
    [...vals, limit, offset]
  );
  return rows;
}

async function count({ active = true, id_usuario, id_cliente, id_estado_proceso, id_tipo_proceso, search, con_radicado = false, ocultar_terminados = false } = {}) {
  const db  = await getDb();
  const vals = [active];
  const conds = ['e.active = $1'];
  if (con_radicado) conds.push("NULLIF(BTRIM(e.numero_radicado_despacho), '') IS NOT NULL");
  if (id_usuario)       { vals.push(id_usuario);       conds.push(`e.id_usuario = $${vals.length}`); }
  if (id_cliente)       { vals.push(id_cliente);       conds.push(`e.id_cliente = $${vals.length}`); }
  if (id_estado_proceso){ vals.push(id_estado_proceso); conds.push(`e.id_estado_proceso = $${vals.length}`); }
  if (id_tipo_proceso)  { vals.push(id_tipo_proceso);  conds.push(`combo.id_tipo_proceso = $${vals.length}`); }
  if (ocultar_terminados) conds.push(condicionSinTerminados(vals));
  if (search) {
    vals.push(`%${search}%`);
    const p = vals.length;
    conds.push(`(e.numero_de_expediente ILIKE $${p} OR e.numero_radicado_despacho ILIKE $${p} OR c.nombre ILIKE $${p} OR e.contraparte ILIKE $${p} OR cp.nombre ILIKE $${p} OR tp.nombre ILIKE $${p} OR sp.nombre ILIKE $${p} OR pre.nombre ILIKE $${p})`);
  }
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS total
     FROM expediente e
     LEFT JOIN clientes c ON c.id = e.id_cliente
     LEFT JOIN contraparte cp ON cp.id = e.id_contraparte
     LEFT JOIN tipo_proc_subtipo_proc_tipo_pre combo ON combo.id = e.id_tipo_proc_subtipo_proc_tipo_pre
     LEFT JOIN tipo_proceso tp ON tp.id = combo.id_tipo_proceso
     LEFT JOIN subtipo_proceso sp ON sp.id = combo.id_subtipo_proceso
     LEFT JOIN tipo_pretension pre ON pre.id = combo.id_tipo_pretension
     WHERE ${conds.join(' AND ')}`,
    vals
  );
  return rows[0].total;
}

async function findById(id) {
  const db = await getDb();
  const { rows } = await db.query(`${BASE_SELECT} WHERE e.id = $1`, [id]);
  return rows[0] ?? null;
}

async function findByNumero(numero_de_expediente) {
  const db = await getDb();
  const { rows } = await db.query(`${BASE_SELECT} WHERE e.numero_de_expediente = $1`, [numero_de_expediente]);
  return rows[0] ?? null;
}

// Para acotar listados de tareas/audiencias/documentos/actuaciones a "los
// mios" cuando un abogado (que no ve todos los expedientes) pide todo sin
// filtrar por id_expediente puntual — solo los ids, no hace falta el JOIN
// completo de BASE_SELECT.
async function findIdsByUsuario(idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT id FROM expediente WHERE id_usuario = $1 AND active = TRUE`, [idUsuario]
  );
  return rows.map((r) => Number(r.id));
}

async function create(data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO expediente
        (id_usuario, numero_de_expediente, numero_radicado_despacho, id_cliente, id_calidad_usuario,
         id_tipo_proc_subtipo_proc_tipo_pre, contraparte,
         juzgado_o_autoridad_que_conoce, correo_juzgado, direccion_juzgado, id_estado_proceso, correo_contraparte)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *
    `, [
      userId,
      data.numero_de_expediente,
      data.numero_radicado_despacho ?? null,
      data.id_cliente ?? null,
      data.id_calidad_usuario ?? null,
      data.id_tipo_proc_subtipo_proc_tipo_pre ?? null,
      data.contraparte ?? null,
      data.juzgado_o_autoridad_que_conoce ?? null,
      data.correo_juzgado ?? null,
      data.direccion_juzgado ?? null,
      data.id_estado_proceso ?? null,
      data.correo_contraparte ?? null,
    ]);
    return rows[0];
  });
}

async function update(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = [
      'numero_de_expediente','numero_radicado_despacho','id_usuario',
      'id_cliente','id_calidad_usuario','id_tipo_proc_subtipo_proc_tipo_pre',
      'contraparte','juzgado_o_autoridad_que_conoce','correo_juzgado','direccion_juzgado','id_estado_proceso','correo_contraparte','active',
    ];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findById(id);
    let sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    // La papelera cuenta el plazo desde fecha_eliminacion: reactivar el expediente
    // la borra (si no, la purga se llevaria sus archivos) y desactivarlo la anota.
    if (Object.prototype.hasOwnProperty.call(data, 'active')) {
      const activo = data.active === true || data.active === 'true';
      sets += activo ? ', fecha_eliminacion = NULL' : ', fecha_eliminacion = COALESCE(fecha_eliminacion, now())';
    }
    const { rows } = await tx.query(
      `UPDATE expediente SET ${sets}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    const expediente = rows[0] ?? null;

    if (expediente && Object.prototype.hasOwnProperty.call(data, 'id_estado_proceso') && data.id_estado_proceso != null) {
      const { rows: estadoRows } = await tx.query('SELECT nombre FROM estado_proceso WHERE id = $1', [data.id_estado_proceso]);
      if (ESTADOS_QUE_RETIRAN_SEGUIMIENTO.includes(estadoRows[0]?.nombre)) {
        await tx.query(`
          UPDATE seguimiento_diario sd
          SET hasta = (now() AT TIME ZONE 'America/Bogota')::date, id_usuario_retiro = $2
          FROM expediente_radicado_publico rp
          WHERE sd.id_radicado_publico = rp.id AND rp.id_expediente = $1
            AND rp.active AND sd.hasta IS NULL
        `, [id, userId]);
      }
    }
    return expediente;
  });
}

async function softDelete(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE expediente SET active = FALSE, fecha_eliminacion = COALESCE(fecha_eliminacion, now())
       WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// ── Etapas del expediente ──────────────────────────────────────────────────

async function findEtapas(id_expediente, { active = true } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT ee.*,
           ep.nombre_etapa        AS nombre_etapa,
           ie.nombre              AS nombre_instancia,
           est.nombre             AS nombre_estado_etapa,
           u.nombre               AS nombre_responsable,
           ca.calidad             AS calidad_actor,
           -- 'propia' = nos toca actuar; 'contraparte' = actua el otro lado;
           -- 'ambos' = es del juzgado, no se etiquetó, o el expediente
           -- todavia no tiene calidad asignada (ver etapas-calidad.sql).
           CASE
             WHEN ipp.id_calidad_actor IS NULL OR e.id_calidad_usuario IS NULL THEN 'ambos'
             WHEN ipp.id_calidad_actor = e.id_calidad_usuario THEN 'propia'
             ELSE 'contraparte'
           END AS alcance_calidad
    FROM expediente_etapas ee
    JOIN expediente e ON e.id = ee.id_expediente
    LEFT JOIN etapas_procesales ep ON ep.id = ee.id_etapa
    LEFT JOIN instancias ie        ON ie.id = ee.id_instancia
    LEFT JOIN estado_etapa est     ON est.id = ee.id_estado_etapa
    LEFT JOIN users u              ON u.id  = ee.id_usuario_responsable
    LEFT JOIN iter_procesal_plantilla ipp ON ipp.id = ee.id_iter_plantilla
    LEFT JOIN calidad_usuario ca   ON ca.id = ipp.id_calidad_actor
    WHERE ee.id_expediente = $1 AND ee.active = $2
    ORDER BY ee.orden NULLS LAST, ee.created_at
  `, [id_expediente, active]);
  return rows;
}

async function findEtapaById(id) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT ee.*,
           ep.nombre_etapa AS nombre_etapa,
           est.nombre      AS nombre_estado_etapa
    FROM expediente_etapas ee
    LEFT JOIN etapas_procesales ep ON ep.id = ee.id_etapa
    LEFT JOIN estado_etapa est     ON est.id = ee.id_estado_etapa
    WHERE ee.id = $1
  `, [id]);
  return rows[0] ?? null;
}

async function createEtapa(id_expediente, data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO expediente_etapas
        (id_expediente, id_iter_plantilla, id_etapa, orden, id_instancia,
         id_estado_etapa, fecha_inicio, fecha_vencimiento, fecha_fin_real,
         id_usuario_responsable, observaciones, origen)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *
    `, [
      id_expediente,
      data.id_iter_plantilla ?? null,
      data.id_etapa ?? null,
      data.orden ?? null,
      data.id_instancia ?? null,
      data.id_estado_etapa ?? null,
      data.fecha_inicio ?? null,
      data.fecha_vencimiento ?? null,
      data.fecha_fin_real ?? null,
      data.id_usuario_responsable ?? null,
      data.observaciones ?? null,
      // origen es NOT NULL DEFAULT 'auto' (para etapas generadas desde el iter
      // procesal); pasar NULL explicito viola la restriccion. Creada a mano
      // desde este endpoint, por eso el default aqui es 'manual'.
      data.origen ?? 'manual',
    ]);
    return rows[0];
  });
}

async function updateEtapa(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = [
      'id_etapa','orden','id_instancia','id_estado_etapa','fecha_inicio','fecha_vencimiento',
      'fecha_fin_real','id_usuario_responsable','observaciones','active',
    ];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findEtapaById(id);
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    // Al completarla queda constancia de cuando terminó (si nadie indicó otra fecha).
    let extra = '';
    if (data.id_estado_etapa && data.fecha_fin_real === undefined) {
      const { rows: est } = await tx.query('SELECT nombre FROM estado_etapa WHERE id = $1', [data.id_estado_etapa]);
      if (/^completada$/i.test(est[0]?.nombre || '')) extra = ', fecha_fin_real = COALESCE(fecha_fin_real, CURRENT_DATE)';
    }
    const { rows } = await tx.query(
      `UPDATE expediente_etapas SET ${sets}${extra}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    return rows[0] ?? null;
  });
}

async function softDeleteEtapa(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE expediente_etapas SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// Genera las etapas de un expediente copiando el iter procesal (plantilla)
// del tipo de proceso/subtipo/pretension que le corresponde — asi los
// expedientes nuevos arrancan con el orden real del tramite en vez de que
// cada abogado tenga que ir agregando etapa por etapa a mano y adivinando
// el orden. Idempotente: si ya existe una etapa de una plantilla dada para
// este expediente, no la duplica (indice unico parcial
// uq_exp_etapa_plantilla). Devuelve cuantas etapas (y tareas ligadas a
// ellas, via tareas_plantilla) se crearon.
async function generateEtapasFromPlantilla(id_expediente, userId) {
  return withUser(userId, async (tx) => {
    const exp = await tx.query(
      `SELECT id_tipo_proc_subtipo_proc_tipo_pre, id_calidad_usuario FROM expediente WHERE id = $1`, [id_expediente]
    );
    const combo = exp.rows[0]?.id_tipo_proc_subtipo_proc_tipo_pre;
    const calidadExpediente = exp.rows[0]?.id_calidad_usuario ?? null;
    if (!combo) return { etapas: 0, tareas: 0 };

    // Se generan TODAS las etapas de la plantilla, sin filtrar — la linea de
    // tiempo completa del tramite es util como contexto aunque varios pasos
    // sean actos de la contraparte o del juzgado, no nuestros.
    const { rows: etapasCreadas } = await tx.query(`
      INSERT INTO expediente_etapas
        (id_expediente, id_iter_plantilla, id_etapa, orden, id_instancia, id_estado_etapa, observaciones, origen)
      SELECT
        $1, p.id, p.id_etapa, p.orden, p.id_instancia,
        (SELECT id FROM estado_etapa WHERE nombre = 'Pendiente' LIMIT 1),
        p.observaciones, 'auto'
      FROM iter_procesal_plantilla p
      WHERE p.id_tipo_proc_subtipo_proc_tipo_pre = $2
      ORDER BY p.orden
      ON CONFLICT (id_expediente, id_iter_plantilla) WHERE id_iter_plantilla IS NOT NULL DO NOTHING
      RETURNING id, id_iter_plantilla
    `, [id_expediente, combo]);

    // Tareas plantilla ligadas a las etapas recien creadas (si el iter
    // procesal trae tareas predefinidas para ese paso — ej. "vence termino
    // para excepciones"). No se duplican en reintentos: solo se generan
    // para etapas que se acaban de insertar en esta misma llamada.
    //
    // Solo se auto-genera la tarea si el paso es de ambas partes/juzgado
    // (iter.id_calidad_actor NULL) o coincide con la calidad real del
    // expediente — si el expediente todavia no tiene calidad asignada
    // (calidadExpediente NULL), el filtro no descarta nada: se comporta
    // igual que antes de esta funcionalidad.
    let tareasCreadas = 0;
    if (etapasCreadas.length > 0) {
      const { rows } = await tx.query(`
        INSERT INTO tareas
          (id_expediente, id_expediente_etapa, id_tarea_plantilla, titulo, descripcion, id_estado_tarea, id_prioridad, es_hito_preclusivo, origen)
        SELECT
          $1, ec.id_expediente_etapa, tp.id, tp.titulo, tp.descripcion,
          (SELECT id FROM estado_tarea WHERE nombre = 'Pendiente' LIMIT 1),
          tp.id_prioridad, tp.es_hito_critico, 'auto'
        FROM (SELECT unnest($2::bigint[]) AS id_iter_plantilla, unnest($3::bigint[]) AS id_expediente_etapa) ec
        JOIN iter_procesal_plantilla ipp ON ipp.id = ec.id_iter_plantilla
        JOIN tareas_plantilla tp ON tp.id_iter_plantilla = ec.id_iter_plantilla AND tp.active = true
        WHERE ipp.id_calidad_actor IS NULL
           OR $4::bigint IS NULL
           OR ipp.id_calidad_actor = $4::bigint
        RETURNING id
      `, [
        id_expediente,
        etapasCreadas.map((e) => e.id_iter_plantilla),
        etapasCreadas.map((e) => e.id),
        calidadExpediente,
      ]);
      tareasCreadas = rows.length;
    }

    return { etapas: etapasCreadas.length, tareas: tareasCreadas };
  });
}

module.exports = {
  findAll, count, findById, findByNumero, findIdsByUsuario, create, update, softDelete,
  findEtapas, findEtapaById, createEtapa, updateEtapa, softDeleteEtapa,
  generateEtapasFromPlantilla,
  ESTADOS_QUE_RETIRAN_SEGUIMIENTO,
  ESTADOS_TERMINADOS,
};
