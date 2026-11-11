'use strict';
const { getDb, withUser } = require('../db/client');

// Radicados publicos de un expediente: puede tener varios, uno por cada
// organismo externo donde exista el mismo caso (Rama Judicial, Fiscalia,
// Publicaciones Procesales, SIUGJ, SuperFinanciera...).
async function findByExpediente(idExpediente, { active = true } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT * FROM expediente_radicado_publico
    WHERE id_expediente = $1 AND active = $2
    ORDER BY organismo
  `, [idExpediente, active]);
  return rows;
}

// Guarda las actuaciones que el portal muestra de un radicado (sin repetir las ya guardadas). La primera vez que se
// guarda la lista de un radicado, todo se marca "carga_inicial": ya existía cuando se empezó a vigilar, no es novedad.
const crypto = require('crypto');
const fechaSolo = (v) => (v ? String(v).slice(0, 10) : null);
async function guardarActuacionesExternas(idRadicadoPublico, lista) {
  const filas = (Array.isArray(lista) ? lista : []).map((a) => {
    const fecha = fechaSolo(a.fechaActuacion);
    const actuacion = a.actuacion ?? null;
    const anotacion = a.anotacion ?? null;
    return {
      fecha, actuacion, anotacion,
      inicio: fechaSolo(a.fechaInicial), fin: fechaSolo(a.fechaFinal),
      huella: crypto.createHash('sha1').update(`${fecha}|${actuacion}|${anotacion}`).digest('hex'),
    };
  });
  if (!filas.length) return 0;
  const db = await getDb();
  const { rows: [{ total }] } = await db.query('SELECT COUNT(*)::int AS total FROM radicado_actuacion_externa WHERE id_radicado_publico = $1', [idRadicadoPublico]);
  const { rowCount } = await db.query(`
    INSERT INTO radicado_actuacion_externa
      (id_radicado_publico, fecha_actuacion, actuacion, anotacion, fecha_inicio_termino, fecha_fin_termino, huella, carga_inicial)
    SELECT $1, f, a, n, i, t, h, $8
    FROM unnest($2::date[], $3::text[], $4::text[], $5::date[], $6::date[], $7::text[]) AS x(f, a, n, i, t, h)
    ON CONFLICT (id_radicado_publico, huella) DO NOTHING`,
  [idRadicadoPublico, filas.map((x) => x.fecha), filas.map((x) => x.actuacion), filas.map((x) => x.anotacion),
    filas.map((x) => x.inicio), filas.map((x) => x.fin), filas.map((x) => x.huella), total === 0]);
  // Lo guardado en la primera carga del radicado no es una novedad: ya existía cuando se empezó a vigilar.
  return total === 0 ? 0 : rowCount;
}

async function create(idExpediente, data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO expediente_radicado_publico (id_expediente, organismo, numero_radicado)
      VALUES ($1, $2, $3)
      ON CONFLICT (id_expediente, organismo, numero_radicado)
        DO UPDATE SET active = true
      RETURNING *
    `, [idExpediente, data.organismo, data.numero_radicado]);
    return rows[0];
  });
}

async function findById(id) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM expediente_radicado_publico WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function softDelete(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE expediente_radicado_publico SET active = FALSE WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// Seguimientos vigentes para la fecha solicitada. La configuración es
// persistente, pero la constancia de revisión se busca por día.
async function findAllActivos({ fecha } = {}) {
  const db = await getDb();
  const hoy = fecha || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const { rows } = await db.query(`
    SELECT
      rp.id                AS id_radicado_publico,
      rp.organismo,
      rp.numero_radicado,
      seguimiento.modalidad,
      rp.ultima_fecha_actuacion_conocida,
      rp.ultima_actuacion_texto,
      rp.ultima_verificacion_automatica,
      rp.ultimo_error_consulta,
      rp.fecha_ultimo_error,
      e.id                 AS id_expediente,
      e.numero_de_expediente,
      c.nombre             AS nombre_cliente,
      (
        SELECT cd.id FROM consulta_externa_diaria cd
        WHERE cd.id_radicado_publico = rp.id AND cd.fecha_consulta = $1
        ORDER BY cd.created_at DESC, cd.id DESC LIMIT 1
      )                    AS ultima_consulta_hoy_id,
      (
        SELECT cd.resultado FROM consulta_externa_diaria cd
        WHERE cd.id_radicado_publico = rp.id AND cd.fecha_consulta = $1
        ORDER BY cd.created_at DESC, cd.id DESC LIMIT 1
      )                    AS ultimo_resultado_hoy,
      seguimiento.desde::text AS seguimiento_desde,
      anterior.fecha_consulta AS ultima_revision_fecha,
      anterior.resultado      AS ultima_revision_resultado,
      anterior.nombre_usuario AS ultima_revision_usuario,
      anterior.es_sistema     AS ultima_revision_automatica,
      novedad.fecha_consulta  AS ultima_novedad_fecha,
      COALESCE(conteo.total, 0) AS total_revisiones
    FROM expediente_radicado_publico rp
    JOIN seguimiento_diario seguimiento ON seguimiento.id_radicado_publico = rp.id
      AND seguimiento.desde <= $1::date AND (seguimiento.hasta IS NULL OR seguimiento.hasta > $1::date)
    JOIN expediente e ON e.id = rp.id_expediente
    LEFT JOIN clientes c ON c.id = e.id_cliente
    -- Contexto de cada fila, reuniendo TODAS las páginas donde se ha revisado ese mismo radicado (igual que el historial):
    -- la revisión anterior al día que se mira, la última novedad real y cuántas revisiones lleva hasta ese día.
    LEFT JOIN LATERAL (
      SELECT cd.fecha_consulta::text AS fecha_consulta, cd.resultado, u.nombre AS nombre_usuario,
             (u.email = 'sistema.rama-judicial@koop.internal') AS es_sistema
      FROM consulta_externa_diaria cd
      JOIN expediente_radicado_publico rp2 ON rp2.id = cd.id_radicado_publico
      LEFT JOIN users u ON u.id = cd.id_usuario
      WHERE rp2.id_expediente = rp.id_expediente AND rp2.numero_radicado = rp.numero_radicado
        AND cd.fecha_consulta < $1::date
      ORDER BY cd.fecha_consulta DESC, cd.created_at DESC, cd.id DESC LIMIT 1
    ) anterior ON true
    LEFT JOIN LATERAL (
      SELECT cd.fecha_consulta::text AS fecha_consulta
      FROM consulta_externa_diaria cd
      JOIN expediente_radicado_publico rp2 ON rp2.id = cd.id_radicado_publico
      WHERE rp2.id_expediente = rp.id_expediente AND rp2.numero_radicado = rp.numero_radicado
        AND cd.fecha_consulta <= $1::date AND cd.resultado = 'actuacion_nueva' AND NOT cd.repeticion
      ORDER BY cd.fecha_consulta DESC, cd.created_at DESC LIMIT 1
    ) novedad ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(DISTINCT (cd.id_radicado_publico, cd.fecha_consulta))::int AS total
      FROM consulta_externa_diaria cd
      JOIN expediente_radicado_publico rp2 ON rp2.id = cd.id_radicado_publico
      WHERE rp2.id_expediente = rp.id_expediente AND rp2.numero_radicado = rp.numero_radicado
        AND cd.fecha_consulta <= $1::date
    ) conteo ON true
    WHERE rp.active = true AND e.active = true
    ORDER BY (
      SELECT cd.id FROM consulta_externa_diaria cd
      WHERE cd.id_radicado_publico = rp.id AND cd.fecha_consulta = $1
      LIMIT 1
    ) NULLS FIRST, e.numero_de_expediente, rp.organismo
  `, [hoy]);
  return rows;
}

// Radicados publicos activos de expedientes activos para un organismo
// exacto — usado por el verificador automatico, que solo sabe hablar con
// el portal de Rama Judicial (el unico sin captcha).
async function findActivosPorOrganismo(organismo) {
  const db = await getDb();
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const { rows } = await db.query(`
    SELECT rp.*, e.numero_de_expediente,
      (
        SELECT cd.id FROM consulta_externa_diaria cd
        WHERE cd.id_radicado_publico = rp.id AND cd.fecha_consulta = $2
        ORDER BY cd.created_at DESC, cd.id DESC LIMIT 1
      ) AS ultima_consulta_hoy_id,
      (
        SELECT cd.resultado FROM consulta_externa_diaria cd
        WHERE cd.id_radicado_publico = rp.id AND cd.fecha_consulta = $2
        ORDER BY cd.created_at DESC, cd.id DESC LIMIT 1
      ) AS ultimo_resultado_hoy
    FROM expediente_radicado_publico rp
    JOIN expediente e ON e.id = rp.id_expediente
    WHERE rp.active = true AND e.active = true AND rp.organismo = $1
      AND NULLIF(BTRIM(e.numero_radicado_despacho), '') IS NOT NULL
      AND BTRIM(rp.numero_radicado) = BTRIM(e.numero_radicado_despacho)
      AND EXISTS (SELECT 1 FROM seguimiento_diario s WHERE s.id_radicado_publico = rp.id
        AND s.hasta IS NULL AND s.modalidad = 'automatica'
        AND s.desde <= (now() AT TIME ZONE 'America/Bogota')::date)
  `, [organismo, hoy]);
  return rows;
}

// Guarda lo que el verificador automatico encontro la ultima vez que
// consulto este radicado — no requiere un usuario (no queda como una fila
// de consulta_externa_diaria, que si exige quien la reviso; esto es solo
// el dato en cache para poder comparar la proxima vez).
async function actualizarSeguimientoRama(id, { id_proceso_rama, ultima_fecha_actuacion_conocida, ultima_actuacion_texto }) {
  const db = await getDb();
  const { rows } = await db.query(`
    UPDATE expediente_radicado_publico
    SET id_proceso_rama = $1, ultima_fecha_actuacion_conocida = $2, ultima_actuacion_texto = $3,
        ultima_verificacion_automatica = now(),
        ultimo_error_consulta = NULL, fecha_ultimo_error = NULL
    WHERE id = $4
    RETURNING *
  `, [id_proceso_rama ?? null, ultima_fecha_actuacion_conocida ?? null, ultima_actuacion_texto ?? null, id]);
  return rows[0] ?? null;
}

// Deja constancia de que la revisión automática de este radicado falló (y por qué). Se borra sola cuando una
// revisión posterior sale bien (ver actualizarSeguimientoRama).
async function registrarErrorSeguimientoRama(id, mensaje) {
  const db = await getDb();
  await db.query(
    `UPDATE expediente_radicado_publico SET ultimo_error_consulta = $1, fecha_ultimo_error = now() WHERE id = $2`,
    [String(mensaje || 'No se pudo consultar la Rama Judicial.').slice(0, 500), id]
  );
}

module.exports = { findByExpediente, findById, guardarActuacionesExternas, create, softDelete, findAllActivos, findActivosPorOrganismo, actualizarSeguimientoRama, registrarErrorSeguimientoRama };
