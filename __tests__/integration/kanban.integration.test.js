'use strict';
// Columna "final" (es_final) del kanban: "Tareas realizadas" (u otra que se
// marque asi en el futuro) solo debe listar lo confirmado DENTRO DE LA SEMANA en
// curso (lunes a domingo) — lo de semanas anteriores no se borra, solo deja de listarse ahi (ver
// repositories/kanban.js, findPosicionesByColumna).

process.env.ACCESS_TOKEN_SECRET = 'test-int-secret';
process.env.BCRYPT_SALT_ROUNDS  = '1';
process.env.NODE_ENV            = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const { getDb } = require('../../src/db/client');
const kanban = require('../../src/repositories/kanban');
const { seedRoles, seedUser, assignRole, seedMateria, seedTareasCatalogos } = require('../functional/helpers');

let db, abogadoId, idTablero, idColumnaFinal, idColumnaNormal, idTareaA, idTareaB, idTareaC;

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  const { estadoPendienteId } = await seedTareasCatalogos(db);
  const abogado = await seedUser(db, { nombre: 'Abogado Kanban', email: 'kanban-int@test.com' });
  await assignRole(db, abogado.id, roles.lawyerRoleId);
  abogadoId = Number(abogado.id);

  const { rows: [exp] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-KANBAN-EXP',$2) RETURNING id`,
    [abogadoId, comboId]
  );
  const idExpediente = Number(exp.id);

  const tablero = await kanban.createTablero({ nombre: 'Tablero Kanban Int' }, abogadoId);
  idTablero = Number(tablero.id);

  const colFinal = await kanban.createColumna(
    { id_tablero: idTablero, nombre: 'Tareas realizadas', color: '#00FFFF', es_final: true }, abogadoId
  );
  idColumnaFinal = Number(colFinal.id);
  const colNormal = await kanban.createColumna(
    { id_tablero: idTablero, nombre: 'Completada', color: '#10b981' }, abogadoId
  );
  idColumnaNormal = Number(colNormal.id);

  const tarea = (titulo) => db.query(
    `INSERT INTO tareas (id_expediente, titulo, id_usuario_creador, id_estado_tarea) VALUES ($1,$2,$3,$4) RETURNING id`,
    [idExpediente, titulo, abogadoId, estadoPendienteId]
  ).then((r) => Number(r.rows[0].id));
  idTareaA = await tarea('Tarea A');
  idTareaB = await tarea('Tarea B');
  idTareaC = await tarea('Tarea C');
}, 30000);

test('una columna es_final solo lista lo confirmado dentro de la semana en curso', async () => {
  // Tarea A: confirmada hoy (esta semana).
  await db.query(
    `INSERT INTO tarea_kanban_position (id_tablero, id_columna, tipo_entidad, id_tarea, orden_vertical, fecha_movimiento, id_usuario_movio)
     VALUES ($1,$2,'tarea',$3,0, now(), $4)`,
    [idTablero, idColumnaFinal, idTareaA, abogadoId]
  );
  // Tarea B: confirmada hace 8 días (siempre es una semana anterior) — no debe aparecer, pero sigue existiendo.
  await db.query(
    `INSERT INTO tarea_kanban_position (id_tablero, id_columna, tipo_entidad, id_tarea, orden_vertical, fecha_movimiento, id_usuario_movio)
     VALUES ($1,$2,'tarea',$3,1, now() - interval '8 days', $4)`,
    [idTablero, idColumnaFinal, idTareaB, abogadoId]
  );

  const visibles = await kanban.findPosicionesByColumna(idColumnaFinal);
  expect(visibles.map((r) => Number(r.id_tarea))).toEqual([idTareaA]);

  const todas = (await db.query(
    `SELECT id_tarea FROM tarea_kanban_position WHERE id_columna = $1 AND active`, [idColumnaFinal]
  )).rows;
  expect(todas).toHaveLength(2); // la de la semana pasada sigue en la base, solo no se lista
});

test('una columna normal (sin es_final) lista todo sin importar la fecha', async () => {
  await db.query(
    `INSERT INTO tarea_kanban_position (id_tablero, id_columna, tipo_entidad, id_tarea, orden_vertical, fecha_movimiento, id_usuario_movio)
     VALUES ($1,$2,'tarea',$3,0, now() - interval '6 months', $4)`,
    [idTablero, idColumnaNormal, idTareaC, abogadoId]
  );
  const rows = await kanban.findPosicionesByColumna(idColumnaNormal);
  expect(rows.map((r) => Number(r.id_tarea))).toEqual([idTareaC]);
});

test('crear/editar una columna con color invalido lo rechaza (CHECK de la base)', async () => {
  await expect(
    kanban.createColumna({ id_tablero: idTablero, nombre: 'Mala', color: 'no-hex' }, abogadoId)
  ).rejects.toThrow();
});

// Regresión (nov 2026): arrastrar una tarjeta directo de "En curso" a "Tareas realizadas"
// solo ponía la marca de confirmación; la tarea seguía "En curso" por dentro y, al pasar la
// semana, el tablero la volvía a poner sola en "En curso". Confirmar ahora la deja Completada.
describe('confirmar terminación (tareas.confirmarRealizada)', () => {
  const tareas = require('../../src/repositories/tareas');

  const estadoDe = async (id) => (await db.query(
    `SELECT et.nombre, t.fecha_completado, t.fecha_confirmacion_realizada
     FROM tareas t JOIN estado_tarea et ON et.id = t.id_estado_tarea WHERE t.id = $1`, [id]
  )).rows[0];

  const nuevaTarea = async (titulo, estado) => {
    const { rows: [e] } = await db.query('SELECT id FROM estado_tarea WHERE nombre = $1', [estado]);
    const { rows: [exp] } = await db.query(`SELECT id FROM expediente WHERE numero_de_expediente = 'INT-KANBAN-EXP'`);
    const { rows: [t] } = await db.query(
      `INSERT INTO tareas (id_expediente, titulo, id_usuario_creador, id_estado_tarea) VALUES ($1,$2,$3,$4) RETURNING id`,
      [exp.id, titulo, abogadoId, e.id]
    );
    return Number(t.id);
  };

  test('una tarea que no estaba Completada queda Completada, con fecha de cierre y su historial', async () => {
    const id = await nuevaTarea('Confirmada desde En progreso', 'En progreso');
    await tareas.confirmarRealizada(id, abogadoId);
    const t = await estadoDe(id);
    expect(t.nombre).toBe('Completada');
    expect(t.fecha_completado).not.toBeNull();
    expect(t.fecha_confirmacion_realizada).not.toBeNull();
    const { rows } = await db.query(
      `SELECT datos_despues->>'evento' AS evento FROM auditoria WHERE tabla = 'tareas' AND id_registro = $1 ORDER BY id`, [id]
    );
    expect(rows.map((r) => r.evento)).toEqual(['completada', 'confirmada_realizada']);
  });

  test('una tarea ya Completada conserva su fecha de cierre original y no duplica el historial', async () => {
    const id = await nuevaTarea('Ya completada', 'Completada');
    await db.query(`UPDATE tareas SET fecha_completado = now() - interval '3 days' WHERE id = $1`, [id]);
    const antes = (await estadoDe(id)).fecha_completado;
    await tareas.confirmarRealizada(id, abogadoId);
    const t = await estadoDe(id);
    expect(t.nombre).toBe('Completada');
    expect(new Date(t.fecha_completado).getTime()).toBe(new Date(antes).getTime());
    const { rows } = await db.query(
      `SELECT 1 FROM auditoria WHERE tabla = 'tareas' AND id_registro = $1 AND datos_despues->>'evento' = 'completada'`, [id]
    );
    expect(rows).toHaveLength(0);
  });

  test('una tarea inexistente devuelve null', async () => {
    await expect(tareas.confirmarRealizada(999999, abogadoId)).resolves.toBeNull();
  });
});

describe('reabrir una tarea confirmada (tareas.update)', () => {
  const tareas = require('../../src/repositories/tareas');

  test('pasarla a otro estado deshace la confirmación; re-guardarla Completada no la toca', async () => {
    const { rows: [exp] } = await db.query(`SELECT id FROM expediente WHERE numero_de_expediente = 'INT-KANBAN-EXP'`);
    const { rows: [pend] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Pendiente'`);
    const { rows: [comp] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Completada'`);
    const { rows: [t] } = await db.query(
      `INSERT INTO tareas (id_expediente, titulo, id_usuario_creador, id_estado_tarea) VALUES ($1,'Reabrir',$2,$3) RETURNING id`,
      [exp.id, abogadoId, pend.id]
    );
    await tareas.confirmarRealizada(t.id, abogadoId);

    const regrabada = await tareas.update(t.id, { id_estado_tarea: comp.id }, abogadoId);
    expect(regrabada.fecha_confirmacion_realizada).not.toBeNull();

    const reabierta = await tareas.update(t.id, { id_estado_tarea: pend.id }, abogadoId);
    expect(reabierta.fecha_confirmacion_realizada).toBeNull();
    expect(reabierta.id_usuario_confirmo).toBeNull();
    expect(reabierta.fecha_completado).toBeNull();
  });
});
