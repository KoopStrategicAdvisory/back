'use strict';
const { getDb } = require('../db/client');

// Cuentas externas (Google, Microsoft) vinculadas a cada usuario. Ver
// src/db/oauth-identidades.sql.

async function findByProveedor(proveedor, sujeto) {
  const db = await getDb();
  const { rows } = await db.query(
    'SELECT * FROM user_identidades WHERE proveedor = $1 AND sujeto = $2',
    [proveedor, String(sujeto)],
  );
  return rows[0] ?? null;
}

async function findByUsuario(idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT proveedor, email, created_at, last_login
       FROM user_identidades WHERE id_usuario = $1 ORDER BY proveedor`,
    [idUsuario],
  );
  return rows;
}

// Devuelve la fila creada, o null si el usuario ya tenia OTRA cuenta de ese
// proveedor (o esa cuenta ya era de otra persona): no se pisa nada.
async function vincular(idUsuario, { proveedor, sujeto, email }) {
  const db = await getDb();
  const { rows } = await db.query(
    `INSERT INTO user_identidades (id_usuario, proveedor, sujeto, email, last_login)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [idUsuario, proveedor, String(sujeto), email ? String(email).toLowerCase() : null],
  );
  return rows[0] ?? null;
}

async function marcarUso(id, email) {
  const db = await getDb();
  await db.query(
    'UPDATE user_identidades SET last_login = now(), email = COALESCE($2, email) WHERE id = $1',
    [id, email ? String(email).toLowerCase() : null],
  );
}

async function desvincular(idUsuario, proveedor) {
  const db = await getDb();
  const { rowCount } = await db.query(
    'DELETE FROM user_identidades WHERE id_usuario = $1 AND proveedor = $2',
    [idUsuario, proveedor],
  );
  return rowCount > 0;
}

module.exports = { findByProveedor, findByUsuario, vincular, marcarUso, desvincular };
