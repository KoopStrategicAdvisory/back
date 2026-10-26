'use strict';
const { getDb } = require('../db/client');

// Los avisos del centro de notificaciones (tabla avisos_usuario). Siempre se consulta por usuario: nadie puede
// ver ni marcar los avisos de otra persona.

async function crear({ id_usuario, tipo, titulo, mensaje, enlace }) {
  const db = await getDb();
  const { rows } = await db.query(
    `INSERT INTO avisos_usuario (id_usuario, tipo, titulo, mensaje, enlace) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id_usuario, String(tipo).slice(0, 40), String(titulo).slice(0, 255), mensaje ?? null, enlace ? String(enlace).slice(0, 500) : null]
  );
  return rows[0];
}

async function listar(idUsuario, { limite = 30 } = {}) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT id, tipo, titulo, mensaje, enlace, leido_at, created_at
     FROM avisos_usuario WHERE id_usuario = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [idUsuario, Math.min(Math.max(Number(limite) || 30, 1), 100)]
  );
  return rows;
}

async function contarSinLeer(idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM avisos_usuario WHERE id_usuario = $1 AND leido_at IS NULL`, [idUsuario]);
  return rows[0].n;
}

async function marcarLeido(id, idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(
    `UPDATE avisos_usuario SET leido_at = COALESCE(leido_at, now()) WHERE id = $1 AND id_usuario = $2 RETURNING id`,
    [id, idUsuario]
  );
  return rows[0] ?? null;
}

async function marcarTodosLeidos(idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(`UPDATE avisos_usuario SET leido_at = now() WHERE id_usuario = $1 AND leido_at IS NULL RETURNING id`, [idUsuario]);
  return rows.length;
}

module.exports = { crear, listar, contarSinLeer, marcarLeido, marcarTodosLeidos };
