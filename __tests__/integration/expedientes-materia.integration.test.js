'use strict';
// Filtrar la lista de expedientes por MATERIA (tipo de proceso) y buscar por su nombre ("penal", "laboral"…).
const fs = require('fs');
const path = require('path');
jest.mock('../../src/db/client', () => ({ getDb: jest.fn(), withUser: jest.fn() }));
const client = require('../../src/db/client');
const expedientes = require('../../src/repositories/expedientes');
let db;

beforeAll(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  db = new PGlite();
  await db.waitReady;
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/documentos-paginas.sql'), 'utf8'));
  await db.exec(`INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Proceso Civil'), (2, 'Proceso Penal'), (3, 'Proceso Laboral');
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'Ordinario'), (2, 'Ejecutivo');
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'Reintegro'), (2, 'Pago');
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension) VALUES (1, 1, 1, 2), (2, 2, 1, 1), (3, 3, 2, 1);
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1000, 'Admin', 'admin@test.com', 'hash');
    INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES
      (1000, 'KOOP-2026-1', 1), (1000, 'KOOP-2026-2', 2), (1000, 'KOOP-2026-3', 2), (1000, 'KOOP-2026-4', 3);`);
  client.getDb.mockResolvedValue(db);
}, 60000);
afterAll(async () => { await db?.close(); });

const nums = (filas) => filas.map((f) => f.numero_de_expediente).sort();

test('filtra por materia y el total coincide con lo que se lista', async () => {
  const penales = await expedientes.findAll({ id_tipo_proceso: 2, limit: 50 });
  expect(nums(penales)).toEqual(['KOOP-2026-2', 'KOOP-2026-3']);
  expect(await expedientes.count({ id_tipo_proceso: 2 })).toBe(2);
  expect(nums(await expedientes.findAll({ id_tipo_proceso: 3, limit: 50 }))).toEqual(['KOOP-2026-4']);
  expect(await expedientes.count({})).toBe(4);
});

test('la búsqueda por texto también entiende la materia (y su total)', async () => {
  expect(nums(await expedientes.findAll({ search: 'penal', limit: 50 }))).toEqual(['KOOP-2026-2', 'KOOP-2026-3']);
  expect(await expedientes.count({ search: 'penal' })).toBe(2);
  expect(await expedientes.count({ search: 'laboral' })).toBe(1);
  expect(await expedientes.count({ search: 'ejecutivo' })).toBe(1); // también el subtipo
});

test('materia y búsqueda se combinan', async () => {
  expect(await expedientes.count({ id_tipo_proceso: 2, search: 'KOOP-2026-3' })).toBe(1);
  expect(await expedientes.count({ id_tipo_proceso: 1, search: 'penal' })).toBe(0);
});
