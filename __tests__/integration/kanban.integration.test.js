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
