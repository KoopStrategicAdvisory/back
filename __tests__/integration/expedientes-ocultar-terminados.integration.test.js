'use strict';
// "Ocultar terminados": esconde de la lista los expedientes que ya no requieren revisión
// (sentencia, ganado, perdido, archivado, conciliado, desistido) y deja los demás.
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
  await db.exec(`INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Proceso Civil');
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'Ordinario');
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'Pago');
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension) VALUES (1, 1, 1, 1);
    INSERT INTO estado_proceso (id, nombre) VALUES
      (1, 'En preparación'), (2, 'Activo'), (3, 'Suspendido'), (4, 'En recurso'), (5, 'Conciliado'), (6, 'Desistido'),
      (7, 'Terminado por sentencia'), (8, 'Archivado'), (9, 'Inactivo'), (10, 'Perdido'), (11, 'Ganado');
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1000, 'Admin', 'admin@test.com', 'hash');
    INSERT INTO expediente (id_usuario, id_tipo_proc_subtipo_proc_tipo_pre, numero_de_expediente, id_estado_proceso) VALUES
      (1000, 1, 'KOOP-2026-1', 2), (1000, 1, 'KOOP-2026-2', 7), (1000, 1, 'KOOP-2026-3', 11), (1000, 1, 'KOOP-2026-4', 10),
      (1000, 1, 'KOOP-2026-5', 8), (1000, 1, 'KOOP-2026-6', 5), (1000, 1, 'KOOP-2026-7', 6), (1000, 1, 'KOOP-2026-8', 3),
      (1000, 1, 'KOOP-2026-9', 4), (1000, 1, 'KOOP-2026-10', 9), (1000, 1, 'KOOP-2026-11', 1), (1000, 1, 'KOOP-2026-12', NULL);`);
  client.getDb.mockResolvedValue(db);
}, 60000);
afterAll(async () => { await db?.close(); });

const nums = (filas) => filas.map((f) => f.numero_de_expediente).sort();

test('por defecto se ven todos', async () => {
  expect(await expedientes.count({})).toBe(12);
});

test('con "ocultar terminados" quedan solo los que siguen requiriendo revisión (y el total coincide)', async () => {
  const vivos = await expedientes.findAll({ ocultar_terminados: true, limit: 50 });
  expect(nums(vivos)).toEqual(['KOOP-2026-1', 'KOOP-2026-10', 'KOOP-2026-11', 'KOOP-2026-12', 'KOOP-2026-8', 'KOOP-2026-9'].sort());
  expect(await expedientes.count({ ocultar_terminados: true })).toBe(6);
});

test('se combina con la búsqueda y con el filtro por responsable', async () => {
  expect(await expedientes.count({ ocultar_terminados: true, search: 'KOOP-2026-2' })).toBe(0); // terminado por sentencia
  expect(await expedientes.count({ ocultar_terminados: true, search: 'KOOP-2026-1' })).toBe(4); // 1, 10, 11 y 12 (por texto)
  expect(await expedientes.count({ ocultar_terminados: true, id_usuario: 1000 })).toBe(6);
});
