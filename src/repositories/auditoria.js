'use strict';
const { getDb, withUser } = require('../db/client');

// Tabla append-only: no hay update/softDelete, solo registro y consulta.
// Por ahora la unica tabla que deja rastro aqui es "tareas" (una tarea que
// queda completada, ver repositories/tareas.js) — el JOIN de abajo queda
// listo para cuando se sumen mas tipos de evento sin tener que rehacer nada.
const JOIN_EXPEDIENTE = `LEFT JOIN tareas t ON a.tabla = 'tareas' AND t.id = a.id_registro`;

function condiciones({ tabla, id_registro, id_usuario, id_expediente, desde, hasta } = {}) {
  const vals = [];
  const conds = [];
  if (tabla)         { vals.push(tabla);         conds.push(`a.tabla = $${vals.length}`); }
  if (id_registro)   { vals.push(id_registro);   conds.push(`a.id_registro = $${vals.length}`); }
  if (id_usuario)    { vals.push(id_usuario);    conds.push(`a.id_usuario = $${vals.length}`); }
  if (id_expediente) { vals.push(id_expediente); conds.push(`t.id_expediente = $${vals.length}`); }
  if (desde)          { vals.push(desde);          conds.push(`a.created_at >= $${vals.length}::date`); }
  if (hasta)          { vals.push(hasta);          conds.push(`a.created_at < ($${vals.length}::date + 1)`); }
  return { vals, where: conds.length ? `WHERE ${conds.join(' AND ')}` : '' };
}

async function findAll({ tabla, id_registro, id_usuario, id_expediente, desde, hasta, limit = 50, offset = 0 } = {}) {
  const db = await getDb();
  const { vals, where } = condiciones({ tabla, id_registro, id_usuario, id_expediente, desde, hasta });
  const { rows } = await db.query(
    `SELECT a.*, u.nombre AS nombre_usuario, u.foto_url AS foto_usuario, t.id_expediente, e.numero_de_expediente
     FROM auditoria a
     LEFT JOIN users u ON u.id = a.id_usuario
     ${JOIN_EXPEDIENTE}
     LEFT JOIN expediente e ON e.id = t.id_expediente
     ${where}
     ORDER BY a.created_at DESC
     LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
    [...vals, limit, offset]
  );
  return rows;
}

async function count({ tabla, id_registro, id_usuario, id_expediente, desde, hasta } = {}) {
  const db = await getDb();
  const { vals, where } = condiciones({ tabla, id_registro, id_usuario, id_expediente, desde, hasta });
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM auditoria a ${JOIN_EXPEDIENTE} ${where}`,
    vals
  );
  return rows[0].n;
}

async function findById(id) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT a.*, u.nombre AS nombre_usuario
     FROM auditoria a
     LEFT JOIN users u ON u.id = a.id_usuario
     WHERE a.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

// Registra una entrada de auditoria. Uso tipico: dentro de la misma
// transaccion que hizo el INSERT/UPDATE/DELETE que se quiere dejar trazado.
async function record({ tabla, operacion, id_registro, datos_antes = null, datos_despues = null }, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `INSERT INTO auditoria (tabla, operacion, id_registro, id_usuario, datos_antes, datos_despues)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [tabla, operacion, id_registro, userId ?? null, datos_antes, datos_despues]
    );
    return rows[0];
  });
}

module.exports = { findAll, count, findById, record };
