'use strict';
// Orden de la lista de expedientes por NÚMERO (KOOP-AÑO-SECUENCIA): el 2 va antes que el 10 (no orden de texto).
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
  await db.exec(`INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Civil');
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension) VALUES (1, 1, 1, 1);
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1000, 'Admin', 'admin@test.com', 'hash');`);
  // Se crean a propósito FUERA de orden (el 2 después del 10) para que el orden por id no coincida con el del número.
  for (const n of ['KOOP-2026-10', 'KOOP-2026-9', 'KOOP-2025-30', 'KOOP-2026-2', 'KOOP-2026-1', 'OTRO-FORMATO']) {
    await db.query(`INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES (1000, $1, 1)`, [n]);
  }
  client.getDb.mockResolvedValue(db);
}, 60000);
afterAll(async () => { await db?.close(); });

const numeros = (filas) => filas.map((f) => f.numero_de_expediente);

test('el 1 primero: por año y luego por número, no por texto', async () => {
  expect(numeros(await expedientes.findAll({ orden: 'asc', limit: 50 })))
    .toEqual(['KOOP-2025-30', 'KOOP-2026-1', 'KOOP-2026-2', 'KOOP-2026-9', 'KOOP-2026-10', 'OTRO-FORMATO']);
});

test('el último primero', async () => {
  expect(numeros(await expedientes.findAll({ orden: 'desc', limit: 50 })))
    .toEqual(['KOOP-2026-10', 'KOOP-2026-9', 'KOOP-2026-2', 'KOOP-2026-1', 'KOOP-2025-30', 'OTRO-FORMATO']);
});

test('sin orden se conserva el de siempre (los últimos creados primero)', async () => {
  expect(numeros(await expedientes.findAll({ limit: 50 })))
    .toEqual(['OTRO-FORMATO', 'KOOP-2026-1', 'KOOP-2026-2', 'KOOP-2025-30', 'KOOP-2026-9', 'KOOP-2026-10']);
});

test('con paginación el orden se mantiene entre páginas', async () => {
  const p1 = numeros(await expedientes.findAll({ orden: 'asc', limit: 3, offset: 0 }));
  const p2 = numeros(await expedientes.findAll({ orden: 'asc', limit: 3, offset: 3 }));
  expect([...p1, ...p2]).toEqual(['KOOP-2025-30', 'KOOP-2026-1', 'KOOP-2026-2', 'KOOP-2026-9', 'KOOP-2026-10', 'OTRO-FORMATO']);
});

test('un valor de orden raro se ignora (no entra al SQL)', async () => {
  const filas = await expedientes.findAll({ orden: "asc; DROP TABLE expediente", limit: 50 });
  expect(filas).toHaveLength(6);
});
