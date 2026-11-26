'use strict';
// Migración roles-emprendedor.sql: el rol "emprendedor" se desactiva UNA vez.

process.env.NODE_ENV = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const fs = require('fs');
const path = require('path');
const { getDb } = require('../../src/db/client');
const catalogos = require('../../src/repositories/catalogos');

const MIGRACION = fs.readFileSync(path.join(__dirname, '../../src/db/roles-emprendedor.sql'), 'utf8');

test('desactiva el rol emprendedor, deja los demás y no vuelve a apagarlo si alguien lo reactiva', async () => {
  const db = await getDb();
  // La base de pruebas nace con la migración ya aplicada (marca puesta); se reinicia para probarla desde cero.
  await db.query(`DELETE FROM migracion_aplicada WHERE nombre = 'desactivar-rol-emprendedor'`);
  await db.query(`INSERT INTO roles (nombre, active) VALUES ('emprendedor', TRUE), ('abogado', TRUE) ON CONFLICT (nombre) DO UPDATE SET active = TRUE`);

  await db.exec(MIGRACION);

  const activos = (await catalogos.roles.findAll()).map((r) => r.nombre);
  expect(activos).toContain('abogado');
  expect(activos).not.toContain('emprendedor');

  // Alguien lo reactiva a propósito: el siguiente arranque del servidor lo respeta.
  await db.query(`UPDATE roles SET active = TRUE WHERE nombre = 'emprendedor'`);
  await db.exec(MIGRACION);
  expect((await catalogos.roles.findAll()).map((r) => r.nombre)).toContain('emprendedor');
});

test('el seed de una base nueva ya trae el rol emprendedor desactivado', () => {
  const seed = fs.readFileSync(path.join(__dirname, '../../src/db/seed.sql'), 'utf8');
  expect(seed).toMatch(/\(11, 'emprendedor', FALSE,/);
});
