'use strict';
// Migración retirar-seguimiento-terminados.sql: los expedientes que YA estaban en un
// estado terminal cuando se agregó esta regla se retiran de la consulta diaria UNA
// sola vez (los que se cierran después ya los retira solo expedientes.update, ver
// seguimiento-diario.integration.test.js).

process.env.NODE_ENV = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const fs = require('fs');
const path = require('path');
const { getDb } = require('../../src/db/client');
const { seedRoles, seedUser, seedMateria } = require('../functional/helpers');

const MIGRACION = fs.readFileSync(path.join(__dirname, '../../src/db/retirar-seguimiento-terminados.sql'), 'utf8');
const MARCA = 'retirar-seguimiento-expedientes-terminados';

async function crearExpediente(db, { numero, idEstadoProceso, abogadoId, comboId }) {
  const { rows: [exp] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre, id_estado_proceso)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [abogadoId, numero, comboId, idEstadoProceso]
  );
  const { rows: [rp] } = await db.query(
    `INSERT INTO expediente_radicado_publico (id_expediente, organismo, numero_radicado)
     VALUES ($1, 'Consulta de procesos Rama Judicial', $2) RETURNING id`,
    [exp.id, numero]
  );
  await db.query(
    `INSERT INTO seguimiento_diario (id_radicado_publico, modalidad, id_usuario) VALUES ($1, 'manual', $2)`,
    [rp.id, abogadoId]
  );
  return { idExpediente: Number(exp.id), idRadicadoPublico: Number(rp.id) };
}

async function hastaDe(db, idRadicadoPublico) {
  const { rows: [fila] } = await db.query(
    `SELECT hasta FROM seguimiento_diario WHERE id_radicado_publico = $1 AND modalidad IS NOT NULL ORDER BY id DESC LIMIT 1`,
    [idRadicadoPublico]
  );
  return fila?.hasta ?? null;
}

test('retira una sola vez el seguimiento de expedientes ya terminales, sin tocar los demás ni repetirse', async () => {
  const db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  const abogado = await seedUser(db, { nombre: 'Abogado Migración', email: 'migracion@test.com' });
  const abogadoId = Number(abogado.id);

  await db.query(`
    INSERT INTO estado_proceso (nombre) VALUES ('Terminado por sentencia'), ('Activo')
    ON CONFLICT (nombre) DO NOTHING
  `);
  const { rows: [terminal] } = await db.query(`SELECT id FROM estado_proceso WHERE nombre = 'Terminado por sentencia'`);
  const { rows: [activo] } = await db.query(`SELECT id FROM estado_proceso WHERE nombre = 'Activo'`);

  const cerrado = await crearExpediente(db, { numero: 'MIG-CERRADO', idEstadoProceso: terminal.id, abogadoId, comboId });
  const abierto = await crearExpediente(db, { numero: 'MIG-ABIERTO', idEstadoProceso: activo.id, abogadoId, comboId });

  // La base de pruebas nace con la migración ya aplicada (marca puesta, sobre tablas
  // vacías); se reinicia para probarla desde cero con los datos ya sembrados.
  await db.query(`DELETE FROM migracion_aplicada WHERE nombre = $1`, [MARCA]);
  await db.exec(MIGRACION);

  expect(await hastaDe(db, cerrado.idRadicadoPublico)).not.toBeNull();
  expect(await hastaDe(db, abierto.idRadicadoPublico)).toBeNull();

  // Segunda corrida (idempotencia): no debe volver a tocar nada.
  const hastaTrasPrimeraCorrida = await hastaDe(db, cerrado.idRadicadoPublico);
  await db.exec(MIGRACION);
  expect(await hastaDe(db, cerrado.idRadicadoPublico)).toEqual(hastaTrasPrimeraCorrida);
  expect(await hastaDe(db, abierto.idRadicadoPublico)).toBeNull();

  // Alguien reabre a mano el seguimiento del expediente ya cerrado (fuera de la app):
  // como la marca ya quedó puesta, volver a correr el archivo no se lo vuelve a quitar.
  await db.query(
    `INSERT INTO seguimiento_diario (id_radicado_publico, modalidad, id_usuario) VALUES ($1, 'manual', $2)`,
    [cerrado.idRadicadoPublico, abogadoId]
  );
  await db.exec(MIGRACION);
  expect(await hastaDe(db, cerrado.idRadicadoPublico)).toBeNull();

  const marcas = (await db.query(`SELECT COUNT(*)::int AS n FROM migracion_aplicada WHERE nombre = $1`, [MARCA])).rows[0].n;
  expect(marcas).toBe(1);
});
