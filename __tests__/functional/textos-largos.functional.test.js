'use strict';
// Regresión: un título o una autoridad de más de 255 letras hacía fallar el guardado con
// "Algún texto es demasiado largo". Ahora se puede escribir todo lo que haga falta.
process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, 'db-client'));
});

const request = require('supertest');
const { getDb } = require('../../src/db/client');
const { makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor, seedTareasCatalogos, seedTipoActuacion } = require('./helpers');

let app; let token; let expedienteId; let cats;
const LARGO = 'Consultar con el JUZGADO 008 CIVIL MUNICIPAL DE EJECUCIÓN DE SENTENCIAS DE BOGOTÁ sobre el estado de la liquidación del crédito, '.repeat(8).trim(); // ~1000 letras

beforeAll(async () => {
  const db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  cats = await seedTareasCatalogos(db);
  await seedTipoActuacion(db);
  const u = await seedUser(db, { nombre: 'Abogada Larga', email: 'larga@koop.test' });
  await assignRole(db, u.id, roles.lawyerRoleId);
  token = tokenFor({ id: u.id, nombre: u.nombre, email: u.email, roles: ['abogado'] });
  const { rows: [e] } = await db.query(`INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1, 'KOOP-2026-500', $2) RETURNING id`, [u.id, comboId]);
  expedienteId = Number(e.id);
  app = makeApp();
}, 60000);

const auth = (r) => r.set('Authorization', `Bearer ${token}`);

test('una actuación acepta título y autoridad muy largos', async () => {
  const db = await getDb();
  const { rows: [tipo] } = await db.query(`SELECT id FROM tipo_actuacion LIMIT 1`);
  const res = await auth(request(app).post('/api/actuaciones')).send({
    id_expediente: expedienteId, fecha: '2026-10-07', id_tipo_actuacion: Number(tipo.id),
    titulo: LARGO, autoridad_emite: LARGO, descripcion: LARGO,
  });
  expect(res.status).toBe(201);
  expect(res.body.titulo).toHaveLength(LARGO.length);
  expect(res.body.autoridad_emite).toHaveLength(LARGO.length);
});

test('una tarea acepta un título muy largo', async () => {
  const res = await auth(request(app).post('/api/tareas')).send({ id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, titulo: LARGO });
  expect(res.status).toBe(201);
  expect(res.body.titulo).toHaveLength(LARGO.length);
});
