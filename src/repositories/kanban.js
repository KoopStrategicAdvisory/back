'use strict';
const { getDb, withUser } = require('../db/client');

// ── Tableros ───────────────────────────────────────────────────────────────

async function findTableros({ id_usuario, id_expediente, active = true, limit = 50, offset = 0 } = {}) {
  const db = await getDb();
  const vals = [active];
  const conds = ['tk.active = $1'];
  if (id_expediente) { vals.push(id_expediente); conds.push(`tk.id_expediente = $${vals.length}`); }

  let query = `
    SELECT DISTINCT tk.*, u.nombre AS nombre_propietario
    FROM tablero_kanban tk
    LEFT JOIN users u ON u.id = tk.id_usuario_propietario
  `;

  if (id_usuario) {
    vals.push(id_usuario);
    query += `
      LEFT JOIN tablero_kanban_usuario tku ON tku.id_tablero = tk.id AND tku.id_usuario = $${vals.length}
    `;
    conds.push(`(tk.id_usuario_propietario = $${vals.length} OR tk.es_publico = TRUE OR tku.id_usuario IS NOT NULL)`);
  }

  query += ` WHERE ${conds.join(' AND ')} ORDER BY tk.nombre LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`;
  const { rows } = await db.query(query, [...vals, limit, offset]);
  return rows;
}

async function findTableroById(id) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT tk.*, u.nombre AS nombre_propietario
    FROM tablero_kanban tk
    LEFT JOIN users u ON u.id = tk.id_usuario_propietario
    WHERE tk.id = $1
  `, [id]);
  return rows[0] ?? null;
}

async function createTablero(data, userId) {
  return withUser(userId, async (tx) => {
    // tipo_granularidad y tipo_ambito son NOT NULL en el esquema (con CHECK de
    // valores permitidos) pero nunca se pedian en la validacion ni los mandaba
    // el front — cualquier intento de crear un tablero tiraba un 500 ("null
    // value ... violates not-null constraint"). Se les da un default sensato
    // para el caso comun (tablero de tareas, compartido en la firma) sin dejar
    // de aceptar un valor explicito si algun dia se necesita otro tipo.
    const { rows } = await tx.query(`
      INSERT INTO tablero_kanban
        (nombre, descripcion, tipo_granularidad, tipo_ambito,
         id_expediente, id_usuario_propietario, es_publico, filtros_default, vista_default)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING *
    `, [
      data.nombre, data.descripcion ?? null,
      data.tipo_granularidad ?? 'tareas', data.tipo_ambito ?? (data.id_expediente ? 'expediente' : 'firma'),
      data.id_expediente ?? null, userId,
      data.es_publico ?? false,
      data.filtros_default ?? null, data.vista_default ?? null,
    ]);
    return rows[0];
  });
}

async function updateTablero(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = ['nombre','descripcion','tipo_granularidad','tipo_ambito','es_publico','filtros_default','vista_default','active'];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findTableroById(id);
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    const { rows } = await tx.query(
      `UPDATE tablero_kanban SET ${sets}, updated_at = now() WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    return rows[0] ?? null;
  });
}

async function softDeleteTablero(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE tablero_kanban SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

async function addUsuarioTablero(id_tablero, id_usuario, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `INSERT INTO tablero_kanban_usuario (id_tablero, id_usuario) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *`,
      [id_tablero, id_usuario]
    );
    return rows[0] ?? null;
  });
}

async function removeUsuarioTablero(id_tablero, id_usuario, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `DELETE FROM tablero_kanban_usuario WHERE id_tablero = $1 AND id_usuario = $2 RETURNING *`,
      [id_tablero, id_usuario]
    );
    return rows[0] ?? null;
  });
}

async function findUsuariosTablero(id_tablero) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT u.id, u.nombre, u.email
    FROM tablero_kanban_usuario tku
    JOIN users u ON u.id = tku.id_usuario
    WHERE tku.id_tablero = $1
    ORDER BY u.nombre
  `, [id_tablero]);
  return rows;
}

// ── Columnas ───────────────────────────────────────────────────────────────

async function findColumnas(id_tablero, { active = true } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT ck.*,
           COALESCE(
             json_agg(
               json_build_object('id', cke.id, 'id_estado_tarea', cke.id_estado_tarea, 'id_estado_etapa', cke.id_estado_etapa)
             ) FILTER (WHERE cke.id IS NOT NULL), '[]'
           ) AS estados_mapeados
    FROM columna_kanban ck
    LEFT JOIN columna_kanban_estado cke ON cke.id_columna = ck.id
    WHERE ck.id_tablero = $1 AND ck.active = $2
    GROUP BY ck.id
    ORDER BY ck.orden
  `, [id_tablero, active]);
  return rows;
}

async function findColumnaById(id) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT * FROM columna_kanban WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function createColumna(data, userId) {
  return withUser(userId, async (tx) => {
    // Sin `orden` explicito, va al final. Se cuentan tambien las columnas eliminadas:
    // el indice unico (id_tablero, orden) las incluye y chocaria con un numero ya usado.
    let orden = data.orden;
    if (orden === undefined || orden === null) {
      const { rows: [m] } = await tx.query('SELECT COALESCE(MAX(orden), -1) + 1 AS siguiente FROM columna_kanban WHERE id_tablero = $1', [data.id_tablero]);
      orden = m.siguiente;
    }
    const { rows } = await tx.query(`
      INSERT INTO columna_kanban
        (id_tablero, nombre, orden, color, wip_limit, es_inicial, es_final, regla_auto_mover)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *
    `, [
      data.id_tablero, data.nombre, orden,
      data.color ?? null, data.wip_limit ?? null,
      data.es_inicial ?? false, data.es_final ?? false, data.regla_auto_mover ?? null,
    ]);
    return rows[0];
  });
}

async function updateColumna(id, data, userId) {
  return withUser(userId, async (tx) => {
    const allowed = ['nombre','orden','color','wip_limit','es_inicial','es_final','regla_auto_mover','active'];
    const entries = Object.entries(data).filter(([k]) => allowed.includes(k));
    if (!entries.length) return findColumnaById(id);
    const sets = entries.map(([k], i) => `${k} = $${i + 1}`).join(', ');
    const vals = entries.map(([, v]) => v);
    const { rows } = await tx.query(
      `UPDATE columna_kanban SET ${sets} WHERE id = $${vals.length + 1} RETURNING *`,
      [...vals, id]
    );
    return rows[0] ?? null;
  });
}

// Reordena las columnas activas de un tablero segun la lista de ids recibida (el primero
// queda de primero). Se hace en dos pasos dentro de una transaccion porque el indice unico
// (id_tablero, orden) no deja intercambiar dos numeros en una sola actualizacion.
async function reordenarColumnas(idTablero, idsEnOrden, userId) {
  return withUser(userId, async (tx) => {
    const { rows: actuales } = await tx.query(
      'SELECT id, orden FROM columna_kanban WHERE id_tablero = $1 AND active = TRUE ORDER BY orden', [idTablero]
    );
    const idsActuales = actuales.map((r) => Number(r.id));
    const pedidos = idsEnOrden.map(Number);
    const mismoConjunto = pedidos.length === idsActuales.length
      && new Set(pedidos).size === pedidos.length
      && pedidos.every((id) => idsActuales.includes(id));
    if (!mismoConjunto) return null;
    // El indice unico (id_tablero, orden) no distingue activas de eliminadas, asi que
    // los numeros de las columnas eliminadas siguen "ocupados" para siempre. Por eso NO
    // se renumera a 0..n-1: se permutan los mismos numeros que ya tenian las columnas
    // activas (los unicos que se sabe que no chocan con nada).
    const ordenesActuales = actuales.map((r) => Number(r.orden));
    // El punto de partida queda por encima de todos los numeros ya usados (tambien los de columnas eliminadas).
    const { rows: [m] } = await tx.query('SELECT COALESCE(MAX(orden), 0) + 1 AS base FROM columna_kanban WHERE id_tablero = $1', [idTablero]);
    const base = Number(m.base);
    for (let i = 0; i < pedidos.length; i += 1) {
      await tx.query('UPDATE columna_kanban SET orden = $1 WHERE id = $2', [base + i, pedidos[i]]);
    }
    for (let i = 0; i < pedidos.length; i += 1) {
      await tx.query('UPDATE columna_kanban SET orden = $1 WHERE id = $2', [ordenesActuales[i], pedidos[i]]);
    }
    // Ojo: seguir usando `tx` (no `findColumnas`, que abre su propia conexión con
    // getDb()) — dentro de una transacción PGlite solo admite una conexión a la vez,
    // y una segunda se quedaba esperando a la primera para siempre (deadlock).
    const { rows } = await tx.query(`
      SELECT ck.*,
             COALESCE(
               json_agg(
                 json_build_object('id', cke.id, 'id_estado_tarea', cke.id_estado_tarea, 'id_estado_etapa', cke.id_estado_etapa)
               ) FILTER (WHERE cke.id IS NOT NULL), '[]'
             ) AS estados_mapeados
      FROM columna_kanban ck
      LEFT JOIN columna_kanban_estado cke ON cke.id_columna = ck.id
      WHERE ck.id_tablero = $1 AND ck.active = TRUE
      GROUP BY ck.id
      ORDER BY ck.orden
    `, [idTablero]);
    return rows;
  });
}

async function contarPosicionesActivas(idColumna) {
  const db = await getDb();
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS total FROM tarea_kanban_position WHERE id_columna = $1 AND active = TRUE', [idColumna]
  );
  return rows[0].total;
}

async function softDeleteColumna(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE columna_kanban SET active = FALSE WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

async function addEstadoColumna(id_columna, { id_estado_tarea, id_estado_etapa }, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(`
      INSERT INTO columna_kanban_estado (id_columna, id_estado_tarea, id_estado_etapa)
      VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING
      RETURNING *
    `, [id_columna, id_estado_tarea ?? null, id_estado_etapa ?? null]);
    return rows[0] ?? null;
  });
}

async function removeEstadoColumna(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `DELETE FROM columna_kanban_estado WHERE id = $1 RETURNING *`, [id]
    );
    return rows[0] ?? null;
  });
}

// ── Posiciones Kanban ──────────────────────────────────────────────────────

// Una columna "final" (es_final, p.ej. "Tareas realizadas") solo muestra lo
// confirmado DENTRO DE LA SEMANA EN CURSO (de lunes a domingo, hora de Bogotá) —
// lo de semanas anteriores no se borra (la tarea sigue existiendo y sigue
// completada, y la lista de Tareas conserva todo el historial), simplemente
// deja de listarse aqui. fecha_movimiento ya se actualiza solo cada vez que la tarjeta entra a
// una columna (ver upsertPosicion), asi que no hace falta ninguna columna nueva.
async function findPosicionesByColumna(id_columna, { active = true } = {}) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT kp.*,
           t.titulo AS titulo_tarea,
           ee.id_etapa AS id_etapa_ref
    FROM tarea_kanban_position kp
    JOIN columna_kanban ck          ON ck.id = kp.id_columna
    LEFT JOIN tareas t              ON t.id = kp.id_tarea
    LEFT JOIN expediente_etapas ee  ON ee.id = kp.id_expediente_etapa
    WHERE kp.id_columna = $1 AND kp.active = $2
      AND (
        NOT ck.es_final
        OR date_trunc('week', kp.fecha_movimiento AT TIME ZONE 'America/Bogota')
           = date_trunc('week', now() AT TIME ZONE 'America/Bogota')
      )
    ORDER BY kp.orden_vertical NULLS LAST
  `, [id_columna, active]);
  return rows;
}

async function upsertPosicion(data, userId) {
  return withUser(userId, async (tx) => {
    // El unico indice que existe de verdad es 'uq_pos_tarea' (parcial: solo
    // cubre filas con id_tarea) — 'uq_kanban_pos_tarea' nunca existio en el
    // esquema, asi que todo intento de crear/mover una tarjeta tiraba un
    // "constraint does not exist". El ON CONFLICT tiene que apuntar al indice
    // parcial por columnas+predicado, igual que con la plantilla de etapas.
    //
    // orden_vertical es NOT NULL: sin esta tarjeta al final de la columna, un
    // llamado sin ese dato (p.ej. un E2E o una integracion que no lo calcula)
    // tiraba un 500 en vez de simplemente ubicarla al final.
    let ordenVertical = data.orden_vertical;
    if (ordenVertical === undefined || ordenVertical === null) {
      const { rows: [m] } = await tx.query(
        'SELECT COALESCE(MAX(orden_vertical), -1) + 1 AS siguiente FROM tarea_kanban_position WHERE id_columna = $1 AND active = TRUE',
        [data.id_columna]
      );
      ordenVertical = m.siguiente;
    }
    const { rows } = await tx.query(`
      INSERT INTO tarea_kanban_position
        (id_tablero, id_columna, tipo_entidad, id_tarea, id_expediente_etapa,
         orden_vertical, fecha_movimiento, id_usuario_movio)
      VALUES ($1,$2,$3,$4,$5,$6,now(),$7)
      ON CONFLICT (id_tablero, id_tarea) WHERE id_tarea IS NOT NULL DO UPDATE
        SET id_columna = EXCLUDED.id_columna, orden_vertical = EXCLUDED.orden_vertical,
            fecha_movimiento = now(), id_usuario_movio = EXCLUDED.id_usuario_movio, updated_at = now(),
            active = true
      RETURNING *
    `, [
      data.id_tablero, data.id_columna, data.tipo_entidad,
      data.id_tarea ?? null, data.id_expediente_etapa ?? null,
      ordenVertical, userId,
    ]);
    return rows[0];
  });
}

async function removePosicion(id, userId) {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `UPDATE tarea_kanban_position SET active = FALSE, updated_at = now() WHERE id = $1 RETURNING id`, [id]
    );
    return rows[0] ?? null;
  });
}

// ── Control de acceso ─────────────────────────────────────────────────────

// Puede ver/mover tarjetas de un tablero: su propietario, cualquiera si es
// publico, o quien fue invitado.
async function tieneAccesoTablero(idTablero, idUsuario) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT 1
    FROM tablero_kanban tk
    LEFT JOIN tablero_kanban_usuario tku ON tku.id_tablero = tk.id AND tku.id_usuario = $2
    WHERE tk.id = $1 AND tk.active
      AND (tk.id_usuario_propietario = $2 OR tk.es_publico = TRUE OR tku.id_usuario IS NOT NULL)
  `, [idTablero, idUsuario]);
  return rows.length > 0;
}

async function findTableroIdDePosicion(idPosicion) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT id_tablero FROM tarea_kanban_position WHERE id = $1`, [idPosicion]);
  return rows[0]?.id_tablero ?? null;
}

async function findTableroIdDeEstadoColumna(idEstadoColumna) {
  const db = await getDb();
  const { rows } = await db.query(`
    SELECT c.id_tablero
    FROM columna_kanban_estado cke JOIN columna_kanban c ON c.id = cke.id_columna
    WHERE cke.id = $1
  `, [idEstadoColumna]);
  return rows[0]?.id_tablero ?? null;
}

module.exports = {
  reordenarColumnas, contarPosicionesActivas,
  tieneAccesoTablero, findTableroIdDePosicion, findTableroIdDeEstadoColumna,
  findTableros, findTableroById, createTablero, updateTablero, softDeleteTablero,
  addUsuarioTablero, removeUsuarioTablero, findUsuariosTablero,
  findColumnas, findColumnaById, createColumna, updateColumna, softDeleteColumna,
  addEstadoColumna, removeEstadoColumna,
  findPosicionesByColumna, upsertPosicion, removePosicion,
};
