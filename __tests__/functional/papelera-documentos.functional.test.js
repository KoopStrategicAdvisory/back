'use strict';
/**
 * Pruebas funcionales — Papelera de documentos y expedientes (S3 simulado)
 *
 * Regresión del reporte de nov-2026: al eliminar documentos desde la app los
 * archivos se quedaban para siempre en S3 (bucket lleno de objetos que nadie
 * iba a limpiar). Ahora:
 *   1. Eliminar manda el documento a la papelera: el archivo sigue en S3 y se
 *      puede restaurar.
 *   2. Pasado el plazo (PAPELERA_DIAS), la purga borra el objeto de S3 con su
 *      misma key (documentos/<numero_de_expediente>/...) y anota fecha_purga.
 *   3. Si S3 falla, nada se marca como purgado (se reintenta al día siguiente).
 *   4. Eliminar un expediente completo purga también los archivos de todos sus
 *      documentos.
 *   5. Lo eliminado antes de existir la papelera (sin fecha) no se toca solo.
 */

process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, 'db-client'));
});

// S3 simulado en memoria: un Map key -> contenido. Nunca se toca el bucket real.
jest.mock('../../src/services/s3', () => {
  const store = new Map();
  return {
    __store: store,
    documentoPrefix: (n) => `documentos/${String(n).replace(/[^a-zA-Z0-9._-]+/g, '_')}`,
    uploadBuffer: jest.fn(async ({ key, buffer }) => { store.set(key, buffer); return { key }; }),
    deleteObject: jest.fn(async ({ key }) => { store.delete(key); return { key }; }),
    getSignedDownloadUrl: jest.fn(async ({ key }) => `https://s3.simulado/${key}`),
  };
});

jest.mock('../../src/services/consumoPlan', () => ({
  assertCabeAlmacenamiento: jest.fn().mockResolvedValue(undefined),
}));

const request = require('supertest');
const { getDb } = require('../../src/db/client');
const s3 = require('../../src/services/s3');
const { purgarPapelera } = require('../../src/services/papelera');
const { makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor, seedEstadoProceso, datosExpediente } = require('./helpers');

let app, db, token, comboId;

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  await seedEstadoProceso(db);
  ({ comboId } = await seedMateria(db));
  await db.query(`INSERT INTO tipo_documento (id, nombre) VALUES (1, 'Poder') ON CONFLICT DO NOTHING`);
  const admin = await seedUser(db, { nombre: 'Admin Papelera', email: 'admin-papelera@koop.test' });
  await assignRole(db, admin.id, roles.adminRoleId);
  token = `Bearer ${tokenFor({ id: admin.id, nombre: admin.nombre, email: admin.email, roles: ['admin'] })}`;
  app = makeApp();
}, 30000);

beforeEach(() => { s3.deleteObject.mockClear(); });

let n = 0;
async function crearExpediente() {
  n += 1;
  const res = await request(app).post('/api/expedientes').set('Authorization', token)
    .send(datosExpediente(comboId, { numero_de_expediente: `KOOP-2099-${n}` }));
  expect(res.status).toBe(201);
  return res.body;
}

async function subir(idExpediente, nombre = 'poder.txt') {
  const res = await request(app).post('/api/documentos').set('Authorization', token)
    .field('id_expediente', String(idExpediente)).field('id_tipo_documento', '1')
    .attach('file', Buffer.from('contenido de prueba'), { filename: nombre, contentType: 'text/plain' });
  expect(res.status).toBe(201);
  return res.body;
}

// Simula que pasaron `dias` desde que se eliminó (no esperamos 30 días de verdad).
const envejecer = (tabla, id, dias) =>
  db.query(`UPDATE ${tabla} SET fecha_eliminacion = now() - make_interval(days => $2) WHERE id = $1`, [id, dias]);
const fila = async (id) => (await db.query('SELECT * FROM documentos WHERE id = $1', [id])).rows[0];

test('subir → eliminar → (plazo) → purga: el archivo desaparece del bucket con su misma key', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  expect(doc.url_storage).toMatch(new RegExp(`^documentos/${exp.numero_de_expediente}/\\d+-poder\\.txt$`));
  expect(s3.__store.has(doc.url_storage)).toBe(true);

  const del = await request(app).delete(`/api/documentos/${doc.id}`).set('Authorization', token);
  expect(del.status).toBe(204);
  // En la papelera: inactivo, con fecha, y el archivo aún se puede recuperar.
  expect((await fila(doc.id)).fecha_eliminacion).not.toBeNull();
  expect(s3.__store.has(doc.url_storage)).toBe(true);

  // Antes del plazo la purga no lo toca.
  await envejecer('documentos', doc.id, 29);
  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(doc.url_storage)).toBe(true);

  await envejecer('documentos', doc.id, 31);
  const r = await purgarPapelera({ dias: 30 });
  expect(r.purgados).toBeGreaterThanOrEqual(1);
  expect(s3.deleteObject).toHaveBeenCalledWith({ key: doc.url_storage });
  expect(s3.__store.has(doc.url_storage)).toBe(false);
  const despues = await fila(doc.id);
  expect(despues.fecha_purga).not.toBeNull(); // el registro se conserva como constancia

  // Ya purgado: no se puede restaurar y la purga no lo vuelve a pedir.
  const rest = await request(app).post(`/api/documentos/${doc.id}/restaurar`).set('Authorization', token);
  expect(rest.status).toBe(409);
  s3.deleteObject.mockClear();
  await purgarPapelera({ dias: 30 });
  expect(s3.deleteObject).not.toHaveBeenCalledWith({ key: doc.url_storage });
});

test('restaurar desde la papelera lo devuelve a la lista y la purga ya no lo borra', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  await request(app).delete(`/api/documentos/${doc.id}`).set('Authorization', token).expect(204);

  const rest = await request(app).post(`/api/documentos/${doc.id}/restaurar`).set('Authorization', token);
  expect(rest.status).toBe(200);
  expect(rest.body.active).toBe(true);
  expect(rest.body.fecha_eliminacion).toBeNull();

  const lista = await request(app).get(`/api/documentos?id_expediente=${exp.id}`).set('Authorization', token);
  expect(lista.body.map((d) => d.id)).toContain(doc.id);

  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(doc.url_storage)).toBe(true);
});

test('si S3 falla, el documento NO queda marcado como purgado y se reintenta en la siguiente purga', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  await request(app).delete(`/api/documentos/${doc.id}`).set('Authorization', token).expect(204);
  await envejecer('documentos', doc.id, 40);

  s3.deleteObject.mockRejectedValueOnce(new Error('S3 no responde'));
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  const r1 = await purgarPapelera({ dias: 30 });
  errorLog.mockRestore();
  expect(r1.fallidos.map((f) => f.id)).toContain(doc.id);
  expect((await fila(doc.id)).fecha_purga).toBeNull();
  expect(s3.__store.has(doc.url_storage)).toBe(true);

  await purgarPapelera({ dias: 30 });
  expect((await fila(doc.id)).fecha_purga).not.toBeNull();
  expect(s3.__store.has(doc.url_storage)).toBe(false);
});

test('eliminar un expediente completo purga los archivos de todos sus documentos (pasado el plazo)', async () => {
  const exp = await crearExpediente();
  const a = await subir(exp.id, 'demanda.txt');
  const b = await subir(exp.id, 'poder.txt');

  await request(app).delete(`/api/expedientes/${exp.id}`).set('Authorization', token).expect(204);
  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(a.url_storage)).toBe(true); // dentro del plazo: recuperable

  await envejecer('expediente', exp.id, 31);
  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(a.url_storage)).toBe(false);
  expect(s3.__store.has(b.url_storage)).toBe(false);
});

test('reactivar un expediente eliminado lo saca de la papelera (la purga no se lleva sus archivos)', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  await request(app).delete(`/api/expedientes/${exp.id}`).set('Authorization', token).expect(204);
  await envejecer('expediente', exp.id, 31);
  await request(app).put(`/api/expedientes/${exp.id}`).set('Authorization', token).send({ active: true }).expect(200);

  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(doc.url_storage)).toBe(true);
});

test('lo eliminado antes de existir la papelera (sin fecha) no se purga solo', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  // Así quedaron los documentos eliminados antes de este cambio.
  await db.query('UPDATE documentos SET active = FALSE, fecha_eliminacion = NULL WHERE id = $1', [doc.id]);

  await purgarPapelera({ dias: 30 });
  expect(s3.__store.has(doc.url_storage)).toBe(true);
});

test('PUT /documentos ya no permite reactivar a mano (active se ignora)', async () => {
  const exp = await crearExpediente();
  const doc = await subir(exp.id);
  await request(app).delete(`/api/documentos/${doc.id}`).set('Authorization', token).expect(204);
  await request(app).put(`/api/documentos/${doc.id}`).set('Authorization', token).send({ active: true, titulo: 'x' });
  expect((await fila(doc.id)).active).toBe(false);
});
