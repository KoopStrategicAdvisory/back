'use strict';
// El expediente guarda el correo de la contraparte (opcional) para el "correo rápido" de la ficha.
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
  // findById cuenta los folios de los PDF, que viven en esta migración.
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/documentos-paginas.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/correo-contraparte.sql'), 'utf8'));
  await db.exec(`INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Civil');
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension) VALUES (1, 1, 1, 1);
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1000, 'Admin', 'admin@test.com', 'hash');`);
  client.getDb.mockResolvedValue(db);
  client.withUser.mockImplementation((id, fn) => db.transaction(fn));
}, 30000);
afterAll(async () => { await db?.close(); });

const base = { id_tipo_proc_subtipo_proc_tipo_pre: 1, contraparte: 'Empresa X', correo_juzgado: 'j@juzgado.gov.co' };

test('se guarda al crear el expediente y vuelve al consultarlo', async () => {
  const creado = await expedientes.create({ ...base, numero_de_expediente: 'KOOP-2026-1', correo_contraparte: 'abogado@contraparte.com' }, 1000);
  expect(creado.correo_contraparte).toBe('abogado@contraparte.com');
  const leido = await expedientes.findById(creado.id);
  expect(leido.correo_contraparte).toBe('abogado@contraparte.com');
});

test('es opcional: sin él queda vacío', async () => {
  const creado = await expedientes.create({ ...base, numero_de_expediente: 'KOOP-2026-2' }, 1000);
  expect(creado.correo_contraparte).toBeNull();
});

test('se puede cambiar y también borrar al editar', async () => {
  const creado = await expedientes.create({ ...base, numero_de_expediente: 'KOOP-2026-3', correo_contraparte: 'a@x.com' }, 1000);
  const cambiado = await expedientes.update(creado.id, { correo_contraparte: 'b@x.com' }, 1000);
  expect(cambiado.correo_contraparte).toBe('b@x.com');
  const borrado = await expedientes.update(creado.id, { correo_contraparte: null }, 1000);
  expect(borrado.correo_contraparte).toBeNull();
});
