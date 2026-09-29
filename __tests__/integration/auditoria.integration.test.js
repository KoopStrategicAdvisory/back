'use strict';
/**
 * Pruebas de integración — Historial de actividad (GET /expedientes/:id/actividad)
 * y Auditoría general de admin/super_admin (GET /api/auditoria).
 */

process.env.ACCESS_TOKEN_SECRET = 'test-int-secret';
process.env.BCRYPT_SALT_ROUNDS  = '1';
process.env.NODE_ENV            = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const request = require('supertest');
const { getDb } = require('../../src/db/client');
const {
  makeApp, seedRoles, seedUser, assignRole, tokenFor, seedMateria, seedTareasCatalogos,
} = require('../functional/helpers');

let app;
let adminToken, lawyerToken, clienteToken;
let expedienteId;
let estadoPendienteId, estadoCompletadoId;

beforeAll(async () => {
  const db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  const cats = await seedTareasCatalogos(db);
  estadoPendienteId  = cats.estadoPendienteId;
  estadoCompletadoId = cats.estadoCompletadoId;

  const admin  = await seedUser(db, { nombre: 'Admin Auditoria', email: 'admin-auditoria@test.com' });
  const lawyer = await seedUser(db, { nombre: 'Abogada Auditoria', email: 'lawyer-auditoria@test.com' });
  const cliente = await seedUser(db, { nombre: 'Cliente Auditoria', email: 'cliente-auditoria@test.com' });
  await assignRole(db, admin.id, roles.adminRoleId);
  await assignRole(db, lawyer.id, roles.lawyerRoleId);
  await assignRole(db, cliente.id, roles.clientRoleId);
  adminToken   = tokenFor({ id: admin.id, nombre: admin.nombre, email: admin.email, roles: ['admin'] });
  lawyerToken  = tokenFor({ id: lawyer.id, nombre: lawyer.nombre, email: lawyer.email, roles: ['abogado'] });
  clienteToken = tokenFor({ id: cliente.id, nombre: cliente.nombre, email: cliente.email, roles: ['cliente'] });

  const { rows: [exp] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-AUD-EXP',$2) RETURNING id`,
    [lawyer.id, comboId]
  );
  expedienteId = Number(exp.id);
  app = makeApp();

  // Una tarea completada por la abogada deja el registro que las pruebas verifican.
  const nueva = await request(app)
    .post('/api/tareas')
    .set('Authorization', `Bearer ${lawyerToken}`)
    .send({ titulo: 'Presentar memorial', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId });
  await request(app)
    .put(`/api/tareas/${nueva.body.id}`)
    .set('Authorization', `Bearer ${lawyerToken}`)
    .send({ id_estado_tarea: estadoCompletadoId });
}, 30000);

describe('GET /api/expedientes/:id/actividad', () => {
  test('sin auth → 401', async () => {
    const res = await request(app).get(`/api/expedientes/${expedienteId}/actividad`);
    expect(res.status).toBe(401);
  });

  test('un cliente (sin rol de equipo) → 403', async () => {
    const res = await request(app)
      .get(`/api/expedientes/${expedienteId}/actividad`)
      .set('Authorization', `Bearer ${clienteToken}`);
    expect(res.status).toBe(403);
  });

  test('el abogado del expediente ve la tarea completada, con quien y cuando', async () => {
    const res = await request(app)
      .get(`/api/expedientes/${expedienteId}/actividad`)
      .set('Authorization', `Bearer ${lawyerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    const item = res.body.items[0];
    expect(item.datos_despues).toMatchObject({ evento: 'completada', titulo: 'Presentar memorial' });
    expect(item.nombre_usuario).toBe('Abogada Auditoria');
    expect(item.created_at).toBeTruthy();
  });

  test('expediente inexistente → 404', async () => {
    const res = await request(app)
      .get('/api/expedientes/999999/actividad')
      .set('Authorization', `Bearer ${lawyerToken}`);
    expect(res.status).toBe(404);
  });
});

describe('GET /api/auditoria', () => {
  test('sin auth → 401', async () => {
    const res = await request(app).get('/api/auditoria');
    expect(res.status).toBe(401);
  });

  test('un abogado (no admin) → 403', async () => {
    const res = await request(app).get('/api/auditoria').set('Authorization', `Bearer ${lawyerToken}`);
    expect(res.status).toBe(403);
  });

  test('admin ve la actividad de todos los expedientes, con total', async () => {
    const res = await request(app).get('/api/auditoria').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.total).toBeGreaterThanOrEqual(res.body.items.length);
  });

  test('filtra por id_expediente', async () => {
    const res = await request(app)
      .get('/api/auditoria')
      .query({ id_expediente: expedienteId })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.items.every((i) => Number(i.id_expediente) === expedienteId)).toBe(true);
  });

  test('fecha invalida → 400', async () => {
    const res = await request(app)
      .get('/api/auditoria')
      .query({ desde: 'no-es-una-fecha' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });
});
