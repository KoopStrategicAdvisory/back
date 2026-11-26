'use strict';
const { getDb, withUser } = require('../db/client');
const { ROLES_EXTERNOS } = require('../services/planes');

// Plan contratado por la instalación (tabla suscripcion_plan, una sola fila) y consumo actual.

async function obtenerSuscripcion() {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM suscripcion_plan WHERE id = 1`);
  return rows[0] ?? null;
}

async function guardarSuscripcion({ codigo_plan, almacenamiento_gb }, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO suscripcion_plan (id, codigo_plan, almacenamiento_gb, id_usuario_actualiza, updated_at)
      VALUES (1, $1, $2, $3, now())
      ON CONFLICT (id) DO UPDATE SET
        codigo_plan = EXCLUDED.codigo_plan,
        almacenamiento_gb = EXCLUDED.almacenamiento_gb,
        id_usuario_actualiza = EXCLUDED.id_usuario_actualiza,
        -- Asignado a mano por el administrador del sistema: no depende de un cobro, no vence.
        id_suscripcion_mp = NULL,
        vigente_hasta = NULL,
        updated_at = now()
      RETURNING *
    `, [codigo_plan, almacenamiento_gb, userId ?? null]);
    return rows[0];
  });
}

// Bytes ocupados por los documentos vigentes (los eliminados liberan espacio del plan).
async function bytesUsados() {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(tamano_bytes), 0)::bigint AS total FROM documentos WHERE active = true`
  );
  return Number(rows[0].total);
}

// Usuarios internos = cuentas activas con al menos un rol de equipo (no cliente).
async function contarUsuariosInternos() {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT COUNT(DISTINCT u.id)::int AS total
    FROM users u
    JOIN user_rol ur ON ur.id_usuario = u.id
    JOIN roles r     ON r.id = ur.id_rol
    WHERE u.active = true AND LOWER(r.nombre) <> ALL($1::text[])
  `, [ROLES_EXTERNOS]);
  return rows[0].total;
}

async function esUsuarioInterno(idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT 1 FROM user_rol ur JOIN roles r ON r.id = ur.id_rol
    WHERE ur.id_usuario = $1 AND LOWER(r.nombre) <> ALL($2::text[]) LIMIT 1
  `, [idUsuario, ROLES_EXTERNOS]);
  return rows.length > 0;
}

// ── Cobro con Mercado Pago ───────────────────────────────────────────────────

async function crearSuscripcionMp({ codigo_plan, almacenamiento_gb, monto, moneda, id_usuario }) {
  const db = await getDb();
  const { rows } = await db.query(`
    INSERT INTO suscripcion_mp (codigo_plan, almacenamiento_gb, monto, moneda, id_usuario)
    VALUES ($1, $2, $3, $4, $5) RETURNING *
  `, [codigo_plan, almacenamiento_gb, monto, moneda || 'COP', id_usuario ?? null]);
  return rows[0];
}

const CAMPOS_SUSCRIPCION_MP = ['mp_preapproval_id', 'estado', 'init_point', 'proximo_cobro'];

async function actualizarSuscripcionMp(id, cambios) {
  const campos = CAMPOS_SUSCRIPCION_MP.filter((c) => cambios[c] !== undefined);
  if (!campos.length) return findSuscripcionMp(id);
  const db = await getDb();
  const sets = campos.map((c, i) => `${c} = $${i + 2}`).join(', ');
  const { rows } = await db.query(
    `UPDATE suscripcion_mp SET ${sets}, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, ...campos.map((c) => cambios[c])]
  );
  return rows[0] ?? null;
}

async function findSuscripcionMp(id) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM suscripcion_mp WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function findSuscripcionMpPorPreapproval(mpId) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM suscripcion_mp WHERE mp_preapproval_id = $1`, [mpId]);
  return rows[0] ?? null;
}

// Otras suscripciones autorizadas (para cancelarlas al pasar a un plan nuevo y no cobrar doble).
async function suscripcionesActivasExcepto(id) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT * FROM suscripcion_mp WHERE estado IN ('autorizada','pausada') AND id <> $1`, [id]
  );
  return rows;
}

// Idempotente: el mismo cobro puede llegar varias veces por webhook.
async function registrarPago({ id_suscripcion, mp_pago_id, monto, moneda, estado, fecha_pago }) {
  const db = await getDb();
  const { rows } = await db.query(`
    INSERT INTO pagos_plan (id_suscripcion, mp_pago_id, monto, moneda, estado, fecha_pago)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (mp_pago_id) DO UPDATE SET
      estado = EXCLUDED.estado, monto = EXCLUDED.monto, fecha_pago = EXCLUDED.fecha_pago, updated_at = now()
    RETURNING *
  `, [id_suscripcion ?? null, String(mp_pago_id), monto ?? null, moneda || 'COP', estado, fecha_pago ?? null]);
  return rows[0];
}

async function listarPagos({ limit = 50 } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT p.*, s.codigo_plan, s.almacenamiento_gb
    FROM pagos_plan p LEFT JOIN suscripcion_mp s ON s.id = p.id_suscripcion
    ORDER BY COALESCE(p.fecha_pago, p.created_at) DESC
    LIMIT $1
  `, [limit]);
  return rows;
}

// Activa el plan pagado (o extiende su vigencia) ligado a la suscripción de Mercado Pago.
async function aplicarPlanPagado({ codigo_plan, almacenamiento_gb, id_suscripcion_mp, vigente_hasta, id_usuario }) {
  const db = await getDb();
  const { rows } = await db.query(`
    INSERT INTO suscripcion_plan (id, codigo_plan, almacenamiento_gb, id_suscripcion_mp, vigente_hasta, id_usuario_actualiza, updated_at)
    VALUES (1, $1, $2, $3, $4, $5, now())
    ON CONFLICT (id) DO UPDATE SET
      codigo_plan = EXCLUDED.codigo_plan,
      almacenamiento_gb = EXCLUDED.almacenamiento_gb,
      id_suscripcion_mp = EXCLUDED.id_suscripcion_mp,
      vigente_hasta = EXCLUDED.vigente_hasta,
      id_usuario_actualiza = EXCLUDED.id_usuario_actualiza,
      updated_at = now()
    RETURNING *
  `, [codigo_plan, almacenamiento_gb, id_suscripcion_mp, vigente_hasta ?? null, id_usuario ?? null]);
  return rows[0];
}

// ── Métricas de almacenamiento ───────────────────────────────────────────────
// "Usando" = documentos vigentes (cuentan para el plan). "Guardado" = todo lo que hay en S3,
// incluidos los documentos eliminados, que se conservan para poder recuperarlos.

const CATEGORIA_SQL = `
  CASE
    WHEN d.mime_type = 'application/pdf' OR LOWER(d.nombre_archivo) LIKE '%.pdf' THEN 'pdf'
    WHEN d.mime_type LIKE 'image/%' THEN 'imagen'
    WHEN d.mime_type LIKE 'video/%' OR d.mime_type LIKE 'audio/%' THEN 'multimedia'
    WHEN d.mime_type LIKE '%word%' OR d.mime_type LIKE '%sheet%' OR d.mime_type LIKE '%excel%'
      OR d.mime_type LIKE '%presentation%' OR d.mime_type LIKE '%officedocument%' THEN 'office'
    ELSE 'otros'
  END`;

async function resumenAlmacenamiento() {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT
      COUNT(*) FILTER (WHERE active)::int                                    AS docs_vigentes,
      COALESCE(SUM(tamano_bytes) FILTER (WHERE active), 0)::bigint           AS bytes_usando,
      COUNT(*) FILTER (WHERE NOT active)::int                                AS docs_eliminados,
      COALESCE(SUM(tamano_bytes) FILTER (WHERE NOT active), 0)::bigint       AS bytes_eliminados,
      COALESCE(SUM(tamano_bytes), 0)::bigint                                 AS bytes_guardados,
      COALESCE(SUM(tamano_bytes) FILTER (WHERE active AND fecha_carga >= now() - interval '30 days'), 0)::bigint AS bytes_30_dias
    FROM documentos
  `);
  const { rows: porTipo } = await db.query(`
    SELECT ${CATEGORIA_SQL} AS categoria, COUNT(*)::int AS documentos, COALESCE(SUM(d.tamano_bytes), 0)::bigint AS bytes
    FROM documentos d WHERE d.active GROUP BY 1 ORDER BY bytes DESC
  `);
  const r = rows[0];
  const num = (v) => Number(v || 0);
  return {
    docsVigentes: r.docs_vigentes,
    bytesUsando: num(r.bytes_usando),
    docsEliminados: r.docs_eliminados,
    bytesEliminados: num(r.bytes_eliminados),
    bytesGuardados: num(r.bytes_guardados),
    bytes30Dias: num(r.bytes_30_dias),
    porTipo: porTipo.map((t) => ({ categoria: t.categoria, documentos: t.documentos, bytes: num(t.bytes) })),
  };
}

// Uso por persona (quien subió cada documento). Incluye a quienes aún no han subido nada.
async function usoPorUsuario() {
  const db = await getDb();
  const { rows } = await db.query(`
    WITH por_usuario AS (
      SELECT
        d.id_usuario_carga AS id_usuario,
        COUNT(*) FILTER (WHERE d.active)::int                                  AS docs_vigentes,
        COALESCE(SUM(d.tamano_bytes) FILTER (WHERE d.active), 0)::bigint       AS bytes_usando,
        COUNT(*) FILTER (WHERE NOT d.active)::int                              AS docs_eliminados,
        COALESCE(SUM(d.tamano_bytes) FILTER (WHERE NOT d.active), 0)::bigint   AS bytes_eliminados,
        COALESCE(SUM(d.tamano_bytes), 0)::bigint                               AS bytes_guardados,
        COALESCE(SUM(d.tamano_bytes) FILTER (WHERE d.active AND d.fecha_carga >= now() - interval '30 days'), 0)::bigint AS bytes_30_dias,
        MAX(d.fecha_carga)                                                     AS ultima_carga,
        MAX(d.tamano_bytes) FILTER (WHERE d.active)                            AS mayor_archivo
      FROM documentos d
      GROUP BY d.id_usuario_carga
    ),
    tipos AS (
      SELECT d.id_usuario_carga AS id_usuario, ${CATEGORIA_SQL} AS categoria, SUM(d.tamano_bytes)::bigint AS bytes
      FROM documentos d WHERE d.active GROUP BY 1, 2
    ),
    tipos_json AS (
      SELECT id_usuario, jsonb_object_agg(categoria, bytes) AS por_tipo FROM tipos GROUP BY id_usuario
    ),
    equipo AS (
      SELECT DISTINCT u.id FROM users u
      JOIN user_rol ur ON ur.id_usuario = u.id JOIN roles r ON r.id = ur.id_rol
      WHERE u.active = true AND LOWER(r.nombre) <> ALL($1::text[])
    )
    SELECT
      COALESCE(p.id_usuario, e.id)  AS id_usuario,
      u.nombre, u.email, u.foto_url, u.active,
      COALESCE(p.docs_vigentes, 0)    AS docs_vigentes,
      COALESCE(p.bytes_usando, 0)     AS bytes_usando,
      COALESCE(p.docs_eliminados, 0)  AS docs_eliminados,
      COALESCE(p.bytes_eliminados, 0) AS bytes_eliminados,
      COALESCE(p.bytes_guardados, 0)  AS bytes_guardados,
      COALESCE(p.bytes_30_dias, 0)    AS bytes_30_dias,
      p.ultima_carga, p.mayor_archivo,
      COALESCE(t.por_tipo, '{}'::jsonb) AS por_tipo
    FROM por_usuario p
    FULL JOIN equipo e ON e.id = p.id_usuario
    LEFT JOIN users u ON u.id = COALESCE(p.id_usuario, e.id)
    LEFT JOIN tipos_json t ON t.id_usuario IS NOT DISTINCT FROM COALESCE(p.id_usuario, e.id)
    ORDER BY COALESCE(p.bytes_usando, 0) DESC, u.nombre NULLS LAST
  `, [ROLES_EXTERNOS]);
  const num = (v) => Number(v || 0);
  return rows.map((r) => ({
    idUsuario: r.id_usuario,
    nombre: r.id_usuario == null ? 'Sin autor registrado' : (r.nombre || r.email),
    email: r.email ?? null,
    fotoUrl: r.foto_url ?? null,
    activo: r.active ?? null,
    docsVigentes: num(r.docs_vigentes),
    bytesUsando: num(r.bytes_usando),
    docsEliminados: num(r.docs_eliminados),
    bytesEliminados: num(r.bytes_eliminados),
    bytesGuardados: num(r.bytes_guardados),
    bytes30Dias: num(r.bytes_30_dias),
    ultimaCarga: r.ultima_carga ?? null,
    mayorArchivo: num(r.mayor_archivo),
    porTipo: Object.fromEntries(Object.entries(r.por_tipo || {}).map(([k, v]) => [k, num(v)])),
  }));
}

module.exports = {
  resumenAlmacenamiento, usoPorUsuario,
  obtenerSuscripcion, guardarSuscripcion, bytesUsados, contarUsuariosInternos, esUsuarioInterno,
  crearSuscripcionMp, actualizarSuscripcionMp, findSuscripcionMp, findSuscripcionMpPorPreapproval,
  suscripcionesActivasExcepto, registrarPago, listarPagos, aplicarPlanPagado,
};
