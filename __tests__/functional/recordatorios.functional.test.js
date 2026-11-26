'use strict';
/**
 * Recordatorios del calendario por correo: avisan a su responsable a la hora marcada (o con la anticipación elegida),
 * una sola vez, con el título del recordatorio a la vista (asunto y vista previa).
 */
process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';
process.env.FRONTEND_URL         = 'https://koop.test';
process.env.CORREO_EVENTOS       = 'recordatorio';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, 'db-client'));
});
jest.mock('../../src/services/email', () => ({
  sendTemplated: jest.fn(async () => ({ id: 'simulado' })),
  sendEmail: jest.fn(), sendVerificationEmail: jest.fn(), sendPasswordResetEmail: jest.fn(),
}));

const request = require('supertest');
const { getDb } = require('../../src/db/client');
const { sendTemplated } = require('../../src/services/email');
const { enviarRecordatorios } = require('../../src/services/notificacionesCorreo');
const { makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor } = require('./helpers');

let db; let app; let ana; let anaToken; let expedienteId;

// Hora de Colombia "ahora + minutos" como { fecha: 'YYYY-MM-DD', hora: 'HH:MM:SS' }
async function ahoraBogota(minutos = 0) {
  const { rows: [r] } = await db.query(
    `SELECT to_char((now() AT TIME ZONE 'America/Bogota') + make_interval(mins => $1::int), 'YYYY-MM-DD') AS fecha,
            to_char((now() AT TIME ZONE 'America/Bogota') + make_interval(mins => $1::int), 'HH24:MI:SS') AS hora`, [minutos]);
  return r;
}
async function recordatorio({ titulo = 'Vence el plazo del demandado', descripcion = null, fecha, hora = null, aviso = 0, expediente = null, tipo = 'recordatorio' }) {
  const { rows: [e] } = await db.query(
    `INSERT INTO evento_calendario (tipo, titulo, descripcion, fecha, hora, id_expediente, id_usuario_responsable, id_usuario_creador, aviso_minutos_antes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8) RETURNING id`, [tipo, titulo, descripcion, fecha, hora, expediente, ana.id, aviso]);
  return Number(e.id);
}
const correos = () => sendTemplated.mock.calls.map(([c]) => c);

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  ana = await seedUser(db, { nombre: 'Ana Recordatorios', email: 'ana-r@koop.test' });
  await assignRole(db, ana.id, roles.lawyerRoleId);
  anaToken = tokenFor({ id: ana.id, nombre: ana.nombre, email: ana.email, roles: ['abogado'] });
  const { rows: [c] } = await db.query(`INSERT INTO clientes (nombre) VALUES ('María Ortiz') RETURNING id`);
  const { rows: [e] } = await db.query(`INSERT INTO expediente (id_usuario, id_cliente, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,$2,'KOOP-2026-77',$3) RETURNING id`, [ana.id, c.id, comboId]);
  expedienteId = Number(e.id);
  app = makeApp();
}, 60000);

beforeEach(async () => {
  sendTemplated.mockClear();
  sendTemplated.mockImplementation(async () => ({ id: 'simulado' }));
  await db.query(`DELETE FROM evento_calendario`);
});

test('avisa cuando llega la hora, con el título en el asunto y el detalle en la vista previa', async () => {
  const { fecha, hora } = await ahoraBogota(-1);
  await recordatorio({ titulo: 'Contestar la demanda de María', descripcion: 'Revisar anexos antes de radicar', fecha, hora, expediente: expedienteId });

  const r = await enviarRecordatorios();
  expect(r).toMatchObject({ revisados: 1, enviados: 1, errores: 0 });
  const [c] = correos();
  expect(c).toMatchObject({ to: 'ana-r@koop.test', etiqueta: 'Recordatorio', prioridad: true, titulo: 'Contestar la demanda de María' });
  expect(c.subject).toMatch(/^⏰ Contestar la demanda de María — hoy \d{1,2}:\d{2} (a|p)\. m\.$/);
  expect(c.resumen).toContain('Exp. KOOP-2026-77');
  expect(c.resumen).toContain('Revisar anexos antes de radicar');
  expect(c.datos).toEqual(expect.arrayContaining([['Expediente', 'KOOP-2026-77'], ['Cliente', 'María Ortiz'], ['Detalle', 'Revisar anexos antes de radicar']]));
  expect(c.boton.url).toBe(`https://koop.test/admin/expedientes/${expedienteId}`);
});

test('sale una sola vez, aunque la revisión corra varias veces', async () => {
  const { fecha, hora } = await ahoraBogota(-1);
  await recordatorio({ fecha, hora });
  await enviarRecordatorios();
  await enviarRecordatorios();
  await enviarRecordatorios();
  expect(correos()).toHaveLength(1);
});

test('todavía no es la hora: no avisa; y con anticipación avisa antes', async () => {
  const luego = await ahoraBogota(40);
  await recordatorio({ titulo: 'En 40 minutos', fecha: luego.fecha, hora: luego.hora, aviso: 0 });
  await recordatorio({ titulo: 'Avisar 1 hora antes', fecha: luego.fecha, hora: luego.hora, aviso: 60 });
  await enviarRecordatorios();
  const asuntos = correos().map((c) => c.subject);
  expect(asuntos).toHaveLength(1);
  expect(asuntos[0]).toContain('Avisar 1 hora antes');
  expect(correos()[0].parrafos[0]).toContain('1 hora antes');
});

test('"No avisar" (sin anticipación definida) y los que no son recordatorio no mandan nada', async () => {
  const { fecha, hora } = await ahoraBogota(-1);
  await db.query(`INSERT INTO evento_calendario (tipo, titulo, fecha, hora, id_usuario_responsable, id_usuario_creador, aviso_minutos_antes) VALUES ('recordatorio','sin aviso',$1,$2,$3,$3,NULL)`, [fecha, hora, ana.id]);
  await recordatorio({ titulo: 'reunión', fecha, hora, tipo: 'reunion' });
  const r = await enviarRecordatorios();
  expect(r.revisados).toBe(0);
  expect(correos()).toHaveLength(0);
});

test('uno sin hora avisa a las 8:00 a. m. de ese día; uno de hace más de un día ya no se envía', async () => {
  const hoy = (await ahoraBogota(0)).fecha;
  const { rows: [{ pasadas_8 }] } = await db.query(`SELECT (now() AT TIME ZONE 'America/Bogota')::time >= '08:00'::time AS pasadas_8`);
  await recordatorio({ titulo: 'Sin hora', fecha: hoy, hora: null });
  const viejo = await db.query(`SELECT to_char((now() AT TIME ZONE 'America/Bogota')::date - 3, 'YYYY-MM-DD') AS f`);
  await recordatorio({ titulo: 'De hace 3 días', fecha: viejo.rows[0].f, hora: '09:00:00' });
  await enviarRecordatorios();
  const asuntos = correos().map((c) => c.subject);
  expect(asuntos.some((a) => a.includes('De hace 3 días'))).toBe(false);
  expect(asuntos.some((a) => a.includes('Sin hora'))).toBe(pasadas_8);
});

test('si cambias la hora, el aviso vuelve a quedar pendiente; si el correo falla, se reintenta', async () => {
  const { fecha, hora } = await ahoraBogota(-1);
  const id = await recordatorio({ titulo: 'Cambiable', fecha, hora });
  await enviarRecordatorios();
  expect(correos()).toHaveLength(1);

  // se reprograma para dentro de un rato → no sale; al llegar la hora nueva, sale otra vez
  const luego = await ahoraBogota(30);
  const res = await request(app).put(`/api/calendario/eventos/${id}`).set('Authorization', `Bearer ${anaToken}`).send({ fecha: luego.fecha, hora: luego.hora.slice(0, 5) });
  expect(res.status).toBe(200);
  sendTemplated.mockClear();
  await enviarRecordatorios();
  expect(correos()).toHaveLength(0);
  const pasado = await ahoraBogota(-2);
  await request(app).put(`/api/calendario/eventos/${id}`).set('Authorization', `Bearer ${anaToken}`).send({ hora: pasado.hora.slice(0, 5), fecha: pasado.fecha });
  sendTemplated.mockRejectedValueOnce(new Error('Resend caído'));
  const falla = await enviarRecordatorios();
  expect(falla.errores).toBe(1);
  const reintento = await enviarRecordatorios();
  expect(reintento.enviados).toBe(1);
});

test('desde la API: se crea un recordatorio con aviso, y el valor se valida', async () => {
  const { fecha } = await ahoraBogota(0);
  const ok = await request(app).post('/api/calendario/eventos').set('Authorization', `Bearer ${anaToken}`).send({ tipo: 'recordatorio', titulo: 'Desde la pantalla', fecha, hora: '23:59', aviso_minutos_antes: 15 });
  expect(ok.status).toBe(201);
  expect(ok.body.aviso_minutos_antes).toBe(15);
  const mal = await request(app).post('/api/calendario/eventos').set('Authorization', `Bearer ${anaToken}`).send({ tipo: 'recordatorio', titulo: 'x', fecha, aviso_minutos_antes: -5 });
  expect(mal.status).toBe(400);
});

test('con el evento "recordatorio" apagado no se revisa ni se envía nada', async () => {
  const { fecha, hora } = await ahoraBogota(-1);
  await recordatorio({ fecha, hora });
  process.env.CORREO_EVENTOS = 'tarea_asignada';
  try {
    expect(await enviarRecordatorios()).toEqual({ revisados: 0, enviados: 0, errores: 0 });
    expect(correos()).toHaveLength(0);
  } finally { process.env.CORREO_EVENTOS = 'recordatorio'; }
});
