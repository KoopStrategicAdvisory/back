'use strict';
// Historial del expediente (GET /api/expedientes/:id/actividad): tareas completadas + actuaciones y anotaciones,
// mezcladas de la más reciente a la más antigua, con lo esencial de cada una.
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
const { makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor, seedTareasCatalogos } = require('./helpers');

let app; let token; let otroToken; let expedienteId; let cats; let db;
const auth = (t, r) => r.set('Authorization', `Bearer ${t}`);
const actividad = (t = token, q = '') => auth(t, request(app).get(`/api/expedientes/${expedienteId}/actividad${q}`));

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  cats = await seedTareasCatalogos(db);
  const ana = await seedUser(db, { nombre: 'Ana Historial', email: 'ana-h@koop.test' });
  const otro = await seedUser(db, { nombre: 'Otro Abogado', email: 'otro-h@koop.test' });
  await assignRole(db, ana.id, roles.lawyerRoleId);
  await assignRole(db, otro.id, roles.lawyerRoleId);
  token = tokenFor({ id: ana.id, nombre: ana.nombre, email: ana.email, roles: ['abogado'] });
  otroToken = tokenFor({ id: otro.id, nombre: otro.nombre, email: otro.email, roles: ['abogado'] });
  const { rows: [e] } = await db.query(`INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1, 'KOOP-2026-600', $2) RETURNING id`, [ana.id, comboId]);
  expedienteId = Number(e.id);
  app = makeApp();
}, 60000);

async function tipo(nombre, clase) {
  await db.query(`INSERT INTO tipo_actuacion (nombre, clase) VALUES ($1, $2) ON CONFLICT (nombre) DO NOTHING`, [nombre, clase]);
  return Number((await db.query(`SELECT id FROM tipo_actuacion WHERE nombre = $1`, [nombre])).rows[0].id);
}

test('las actuaciones y las anotaciones aparecen en el historial, con lo esencial y quién las registró', async () => {
  const procesal = await tipo('Auto', 'procesal');
  const nota = await tipo('Nota de estado', 'gestion');
  await auth(token, request(app).post('/api/actuaciones')).send({ id_expediente: expedienteId, fecha: '2026-09-29', id_tipo_actuacion: procesal, titulo: 'Fija fecha de audiencia', descripcion: 'Texto largo que NO debe viajar al historial' });
  await auth(token, request(app).post('/api/actuaciones')).send({ id_expediente: expedienteId, fecha: '2026-10-07', id_tipo_actuacion: nota, titulo: 'Visita fallida', destacada: true });

  const res = await actividad();
  expect(res.status).toBe(200);
  const delExp = res.body.items.filter((i) => i.tabla === 'actuaciones');
  expect(delExp).toHaveLength(2);
  const visita = delExp.find((i) => i.datos_despues.titulo === 'Visita fallida');
  expect(visita).toMatchObject({ nombre_usuario: 'Ana Historial', operacion: 'INSERT' });
  expect(visita.datos_despues).toMatchObject({ evento: 'actuacion', tipo: 'Nota de estado', clase: 'gestion', destacada: true });
  // lo esencial: el detalle (descripción) no se incluye
  expect(JSON.stringify(res.body)).not.toContain('NO debe viajar');
});

test('se mezcla con las tareas completadas y queda de la más reciente a la más antigua', async () => {
  const { rows: [t] } = await db.query(`INSERT INTO tareas (id_expediente, titulo, id_estado_tarea) VALUES ($1,'Responder correo',$2) RETURNING id`, [expedienteId, cats.estadoPendienteId]);
  await auth(token, request(app).put(`/api/tareas/${t.id}`)).send({ id_estado_tarea: cats.estadoCompletadoId });

  const items = (await actividad()).body.items;
  expect(items.some((i) => i.tabla === 'tareas' && i.datos_despues.evento === 'completada')).toBe(true);
  const fechas = items.map((i) => new Date(i.created_at).getTime());
  expect(fechas).toEqual([...fechas].sort((a, b) => b - a));
});

test('una actuación borrada ya no aparece, y la paginación respeta el orden', async () => {
  const res0 = await actividad();
  const total = res0.body.items.length;
  const primera = await actividad(token, '?limit=1&offset=0');
  const segunda = await actividad(token, '?limit=1&offset=1');
  expect(primera.body.items[0].id).toBe(res0.body.items[0].id);
  expect(segunda.body.items[0].id).toBe(res0.body.items[1].id);

  const visita = res0.body.items.find((i) => i.datos_despues?.titulo === 'Visita fallida');
  await auth(token, request(app).delete(`/api/actuaciones/${visita.id_registro}`));
  const despues = await actividad();
  expect(despues.body.items).toHaveLength(total - 1);
  expect(despues.body.items.some((i) => i.datos_despues?.titulo === 'Visita fallida')).toBe(false);
});

test('otro abogado que no es responsable del expediente no ve su historial', async () => {
  expect((await actividad(otroToken)).status).toBe(404);
});
