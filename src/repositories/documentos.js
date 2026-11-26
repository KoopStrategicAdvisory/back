'use strict';
const { getDb, withUser } = require('../db/client');

const BASE_SELECT = `
  SELECT d.*,
         td.nombre AS nombre_tipo_documento,
         u.nombre  AS nombre_usuario_carga
  FROM documentos d
  LEFT JOIN tipo_documento td ON td.id = d.id_tipo_documento
  LEFT JOIN users u           ON u.id  = d.id_usuario_carga
`;

async function findAll({ id_expediente, id_expediente_etapa, id_expediente_in, visibilidad_cliente, active = true, limit = 50, offset = 0 } = {}) {
  const db = await getDb();
  const vals = [active];
  const conds = ['d.active = $1'];
  if (id_expediente)       { vals.push(id_expediente);       conds.push(`d.id_expediente = $${vals.length}`); }
  if (id_expediente_etapa) { vals.push(id_expediente_etapa); conds.push(`d.id_expediente_etapa = $${vals.length}`); }
  if (id_expediente_in)    { vals.push(id_expediente_in);    conds.push(`d.id_expediente = ANY($${vals.length}::bigint[])`); }
  if (visibilidad_cliente != null) { vals.push(visibilidad_cliente); conds.push(`d.visibilidad_cliente = $${vals.length}`); }
  const { rows } = await db.query(
    `${BASE_SELECT} WHERE ${conds.join(' AND ')} ORDER BY d.fecha_carga DESC LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
    [...vals, limit, offset]
  );
  return rows;
}

async function findById(id) {
  const db = await getDb();
  const { rows } = await db.query(`${BASE_SELECT} WHERE d.id = $1`, [id]);
  return rows[0] ?? null;
}

async function create(data, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO documentos
        (id_expediente, id_tipo_documento, nombre_archivo, titulo, descripcion,
         url_storage, mime_type, tamano_bytes, fecha_documento,
         id_usuario_carga, id_expediente_etapa, visibilidad_cliente, num_paginas)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING *
    `, [
      data.id_expediente,
      data.id_tipo_documento ?? null,
      data.nombre_archivo,
      data.titulo ?? null,
      data.descripcion ?? null,
      data.url_storage ?? null,
      data.mime_type ?? null,
      data.tamano_bytes ?? null,
      data.fecha_documento ?? null,
      userId,
      data.id_expediente_etapa ?? null,
      data.visibilidad_cliente ?? false,
      data.num_paginas ?? null,
    ]);
    return rows[0];
  });
}

async function update(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = [
      'id_tipo_documento','titulo','descripcion','url_storage','fecha_documento',
      'visibilidad_cliente','id_expediente_etapa',
      // 'active' ya no se acepta aqui: eliminar y restaurar van por softDelete/restaurar,
      // que anotan la fecha de la papelera y no reviven un documento ya purgado de S3.
    ];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findById(id);
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    const { rows } = await tx.query(
      `UPDATE documentos SET ${sets}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    return rows[0] ?? null;
  });
}

async function softDelete(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE documentos SET active = FALSE, fecha_eliminacion = COALESCE(fecha_eliminacion, now()), updated_at = now()
       WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// Saca un documento de la papelera. Solo si su archivo sigue en S3 (no purgado).
async function restaurar(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE documentos SET active = TRUE, fecha_eliminacion = NULL, updated_at = now()
       WHERE id = $1 AND fecha_purga IS NULL RETURNING *`, [id]
    );
    return rows[0] ?? null;
  });
}

// Documentos cuyo archivo ya se puede borrar de S3: eliminados (ellos o su
// expediente) hace mas de `dias` dias, con archivo y aun sin purgar. Los
// eliminados antes de existir la papelera (fecha_eliminacion NULL) no entran.
async function findParaPurgar({ dias, despuesDeId = 0, limit = 200 }) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT d.id, d.url_storage, d.id_expediente
    FROM documentos d
    JOIN expediente e ON e.id = d.id_expediente
    WHERE d.fecha_purga IS NULL AND d.url_storage IS NOT NULL AND d.id > $3
      AND (
        (d.active = FALSE AND d.fecha_eliminacion < now() - make_interval(days => $1))
        OR (e.active = FALSE AND e.fecha_eliminacion < now() - make_interval(days => $1))
      )
    ORDER BY d.id LIMIT $2`, [dias, limit, despuesDeId]);
  return rows;
}

// Se llama SOLO despues de que S3 confirmo el borrado del objeto.
async function marcarPurgado(id) {
  const db = await getDb();
  await db.query('UPDATE documentos SET fecha_purga = now() WHERE id = $1', [id]);
}

// PDFs que todavia no tienen su numero de paginas (los subidos antes de que
// existiera la columna) — de a un lote, para contarlos sin saturar S3.
async function findPdfsSinPaginas(limit = 15) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT id, url_storage FROM documentos
     WHERE active AND num_paginas IS NULL AND url_storage IS NOT NULL
       AND (mime_type = 'application/pdf' OR nombre_archivo ILIKE '%.pdf')
     ORDER BY id LIMIT $1`, [limit]);
  return rows;
}

async function countPdfsSinPaginas() {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM documentos
     WHERE active AND num_paginas IS NULL AND url_storage IS NOT NULL
       AND (mime_type = 'application/pdf' OR nombre_archivo ILIKE '%.pdf')`);
  return rows[0].n;
}

async function setNumPaginas(id, numPaginas) {
  const db = await getDb();
  await db.query('UPDATE documentos SET num_paginas = $2 WHERE id = $1', [id, numPaginas]);
}

module.exports = { findAll, findById, create, update, softDelete, restaurar, findParaPurgar, marcarPurgado, findPdfsSinPaginas, countPdfsSinPaginas, setNumPaginas };
