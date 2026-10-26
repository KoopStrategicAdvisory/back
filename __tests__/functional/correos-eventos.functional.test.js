'use strict';
/**
 * Pruebas funcionales — correos automáticos por evento (plantilla de KOOP + Resend).
 * El envío real se simula: aquí se comprueba A QUIÉN le llega cada aviso, con qué contenido y que
 * un fallo del correo nunca rompa la acción de la persona.
 */
process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';
process.env.FRONTEND_URL         = 'https://koop.test';
const TODOS_LOS_EVENTOS = 'expediente_creado,tarea_asignada,tarea_estado,tarea_finalizada,consulta_externa,tarea_por_vencer,revisor_par,tablero';
process.env.CORREO_EVENTOS       = TODOS_LOS_EVENTOS;

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, 'db-client'));
});
jest.mock('../../src/services/email', () => ({
  sendTemplated: jest.fn(async () => ({ id: 'simulado' })),
  sendEmail: jest.fn(),
  sendVerificationEmail: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
}));

const request = require('supertest');
const { getDb } = require('../../src/db/client');
const { sendTemplated } = require('../../src/services/email');
const notificar = require('../../src/services/notificacionesCorreo');
const {
  makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor, seedTareasCatalogos, datosExpediente,
} = require('./helpers');

let app; let db;
let ana; let beto; let anaToken; let betoToken; // abogados
let clienteId; let expedienteId; let cats;

const hoyBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const sumarDias = (n) => { const d = new Date(`${hoyBogota()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Los avisos se disparan sin esperar a que terminen (así no frenan la acción), hay que darles un instante.
const esperar = async () => { await new Promise((r) => setTimeout(r, 250)); };
const enviados = () => sendTemplated.mock.calls.map(([c]) => c);

async function nuevaTarea(extra = {}) {
  const { rows: [t] } = await db.query(
    `INSERT INTO tareas (id_expediente, titulo, id_usuario_asignado, id_usuario_creador, id_estado_tarea, id_prioridad, fecha_limite)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [expedienteId, extra.titulo || 'Radicar memorial', extra.asignado ?? beto.id, extra.creador ?? ana.id,
      extra.estado ?? cats.estadoPendienteId, cats.prioridadAltaId, extra.fecha ?? null]
  );
  return Number(t.id);
}

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  ana = await seedUser(db, { nombre: 'Ana Gómez', email: 'ana@koop.test' });
  beto = await seedUser(db, { nombre: 'Beto Ruiz', email: 'beto@koop.test' });
  await assignRole(db, ana.id, roles.lawyerRoleId);
  await assignRole(db, beto.id, roles.lawyerRoleId);
  anaToken = tokenFor({ id: ana.id, nombre: ana.nombre, email: ana.email, roles: ['abogado'] });
  betoToken = tokenFor({ id: beto.id, nombre: beto.nombre, email: beto.email, roles: ['abogado'] });
  cats = await seedTareasCatalogos(db);
  const { rows: [c] } = await db.query(`INSERT INTO clientes (nombre, email) VALUES ('Carlos Pérez', 'carlos@cliente.test') RETURNING id`);
  clienteId = Number(c.id);
  const { rows: [e] } = await db.query(
    `INSERT INTO expediente (id_usuario, id_cliente, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre)
     VALUES ($1, $2, 'KOOP-2026-77', $3) RETURNING id`, [ana.id, clienteId, comboId]
  );
  expedienteId = Number(e.id);
  app = makeApp();
  app.locals.comboId = comboId;
}, 60000);

beforeEach(() => { sendTemplated.mockClear(); sendTemplated.mockImplementation(async () => ({ id: 'simulado' })); });

describe('Nueva tarea asignada', () => {
  test('le llega al asignado, con el título, el expediente y quién la asignó', async () => {
    const res = await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Preparar alegatos', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id), fecha_limite: '2026-12-01' });
    expect(res.status).toBe(201);
    await esperar();
    const c = enviados();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ to: 'beto@koop.test', etiqueta: 'Nueva tarea' });
    expect(c[0].subject).toContain('Preparar alegatos');
    expect(c[0].datos).toEqual(expect.arrayContaining([['Expediente', 'KOOP-2026-77'], ['Asignada por', 'Ana Gómez'], ['Fecha límite', '1 de diciembre de 2026']]));
  });

  test('si te la asignas a ti mismo no te llega correo', async () => {
    await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Para mí', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(ana.id) });
    await esperar();
    expect(enviados()).toHaveLength(0);
  });

  test('si el correo falla, la tarea se crea igual', async () => {
    sendTemplated.mockRejectedValue(new Error('Resend caído'));
    const res = await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Con correo caído', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id) });
    expect(res.status).toBe(201);
    await esperar();
  });

  test('reasignarla a otra persona le avisa a la nueva', async () => {
    const id = await nuevaTarea({ asignado: ana.id, creador: ana.id });
    await request(app).put(`/api/tareas/${id}`).set('Authorization', `Bearer ${anaToken}`).send({ id_usuario_asignado: Number(beto.id) });
    await esperar();
    expect(enviados().map((c) => c.to)).toEqual(['beto@koop.test']);
    expect(enviados()[0].etiqueta).toBe('Nueva tarea');
  });
});

describe('Cambio de estado y finalización de una tarea', () => {
  test('cambiar el estado le avisa al asignado y no a quien lo cambió', async () => {
    const id = await nuevaTarea();
    await db.query(`INSERT INTO estado_tarea (nombre) VALUES ('En curso') ON CONFLICT (nombre) DO NOTHING`);
    const { rows: [ec] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'En curso'`);
    const res = await request(app).put(`/api/tareas/${id}`).set('Authorization', `Bearer ${anaToken}`).send({ id_estado_tarea: Number(ec.id) });
    expect(res.status).toBe(200);
    await esperar();
    const c = enviados();
    expect(c.map((x) => x.to)).toEqual(['beto@koop.test']);
    expect(c[0]).toMatchObject({ etiqueta: 'Tarea actualizada' });
    expect(c[0].datos).toEqual(expect.arrayContaining([['Estado anterior', 'Pendiente'], ['Estado nuevo', 'En curso']]));
  });

  test('al completarla, quien la delegó (y el responsable del expediente) recibe el aviso de finalización', async () => {
    const id = await nuevaTarea();
    const res = await request(app).put(`/api/tareas/${id}`).set('Authorization', `Bearer ${betoToken}`).send({ id_estado_tarea: cats.estadoCompletadoId });
    expect(res.status).toBe(200);
    await esperar();
    const c = enviados();
    expect(c).toHaveLength(1); // Ana es la creadora Y la responsable del expediente: un solo correo
    expect(c[0]).toMatchObject({ to: 'ana@koop.test', etiqueta: 'Tarea finalizada' });
    expect(c[0].datos).toEqual(expect.arrayContaining([['Finalizada por', 'Beto Ruiz']]));
  });

  test('guardar la tarea sin cambiar el estado no manda nada', async () => {
    const id = await nuevaTarea();
    await request(app).put(`/api/tareas/${id}`).set('Authorization', `Bearer ${anaToken}`).send({ id_estado_tarea: cats.estadoPendienteId, observaciones: 'nota' });
    await esperar();
    expect(enviados()).toHaveLength(0);
  });
});

describe('Creación de un expediente', () => {
  test('el cliente recibe el aviso con los datos principales y sin la contraparte', async () => {
    const res = await request(app).post('/api/expedientes').set('Authorization', `Bearer ${anaToken}`)
      .send(datosExpediente(app.locals.comboId, { numero_de_expediente: 'KOOP-2026-90', id_cliente: clienteId, juzgado_o_autoridad_que_conoce: 'Juzgado 5 Civil' }));
    expect(res.status).toBe(201);
    await esperar();
    const c = enviados();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ to: 'carlos@cliente.test', etiqueta: 'Nuevo expediente' });
    expect(c[0].subject).toContain('KOOP-2026-90');
    expect(JSON.stringify(c[0])).not.toContain('Contraparte de prueba');
    expect(c[0].datos).toEqual(expect.arrayContaining([['Despacho', 'Juzgado 5 Civil'], ['Abogado responsable', 'Ana Gómez']]));
  });

  test('sin cliente asignado no se manda nada y el expediente se crea', async () => {
    const res = await request(app).post('/api/expedientes').set('Authorization', `Bearer ${anaToken}`)
      .send(datosExpediente(app.locals.comboId, { numero_de_expediente: 'KOOP-2026-91' }));
    expect(res.status).toBe(201);
    await esperar();
    expect(enviados()).toHaveLength(0);
  });
});

describe('Actualización por consultas externas', () => {
  let idRadicado;
  beforeAll(async () => {
    const { rows: [r] } = await db.query(
      `INSERT INTO expediente_radicado_publico (id_expediente, organismo, numero_radicado) VALUES ($1, 'Consulta de procesos Rama Judicial', '11001310500000000000') RETURNING id`, [expedienteId]
    );
    idRadicado = Number(r.id);
  });

  test('una actuación nueva le avisa al abogado responsable, con el detalle', async () => {
    await notificar.consultaExterna({ id_radicado_publico: idRadicado, resultado: 'actuacion_nueva', observacion: 'Generado automáticamente (Rama Judicial) — Fecha de actuación: 2026-10-01 — Actuación: Auto admite' }, 999999);
    const c = enviados();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ to: 'ana@koop.test', etiqueta: 'Consulta externa' });
    expect(c[0].datos).toEqual(expect.arrayContaining([['Radicado consultado', '11001310500000000000'], ['Detalle', 'Fecha de actuación: 2026-10-01 — Actuación: Auto admite']]));
  });

  test('"sin movimiento" no manda correo', async () => {
    await notificar.consultaExterna({ id_radicado_publico: idRadicado, resultado: 'sin_movimiento' }, 999999);
    expect(enviados()).toHaveLength(0);
  });

  test('si quien registra la consulta es el mismo responsable, no se le avisa de lo que hizo', async () => {
    await notificar.consultaExterna({ id_radicado_publico: idRadicado, resultado: 'termino_corriendo' }, Number(ana.id));
    expect(enviados()).toHaveLength(0);
  });
});

describe('Tarea cerca de finalizar', () => {
  test('avisa una sola vez por fecha límite, y otra vez si la fecha cambia', async () => {
    const id = await nuevaTarea({ titulo: 'Contestar demanda', fecha: sumarDias(1) });
    const primera = await notificar.avisarTareasPorVencer();
    expect(primera.enviados).toBeGreaterThanOrEqual(1);
    const mios = enviados().filter((c) => c.subject.includes('Contestar demanda'));
    expect(mios).toHaveLength(1);
    expect(mios[0]).toMatchObject({ to: 'beto@koop.test', etiqueta: 'Tarea por vencer' });
    expect(mios[0].subject).toContain('vence mañana');

    sendTemplated.mockClear();
    await notificar.avisarTareasPorVencer();
    expect(enviados().filter((c) => c.subject.includes('Contestar demanda'))).toHaveLength(0);

    await db.query('UPDATE tareas SET fecha_limite = $1 WHERE id = $2', [sumarDias(2), id]);
    await notificar.avisarTareasPorVencer();
    expect(enviados().filter((c) => c.subject.includes('Contestar demanda'))).toHaveLength(1);
  });

  test('no avisa de tareas lejanas, ya completadas ni sin responsable', async () => {
    await nuevaTarea({ titulo: 'Lejana', fecha: sumarDias(30) });
    await nuevaTarea({ titulo: 'Ya completada', fecha: sumarDias(1), estado: cats.estadoCompletadoId });
    const { rows: [t] } = await db.query(
      `INSERT INTO tareas (id_expediente, titulo, id_estado_tarea, fecha_limite) VALUES ($1, 'Sin dueño', $2, $3) RETURNING id`,
      [expedienteId, cats.estadoPendienteId, sumarDias(1)]
    );
    expect(t.id).toBeTruthy();
    await notificar.avisarTareasPorVencer();
    const asuntos = enviados().map((c) => c.subject).join(' | ');
    expect(asuntos).not.toMatch(/Lejana|Ya completada|Sin dueño/);
  });

  test('si el correo no sale (sin llave de Resend) el aviso queda igual en el centro de notificaciones, una sola vez', async () => {
    const id = await nuevaTarea({ titulo: 'Sin llave', fecha: sumarDias(1) });
    sendTemplated.mockImplementation(async () => ({ skipped: true }));
    await notificar.avisarTareasPorVencer();
    await notificar.avisarTareasPorVencer();
    const { rows } = await db.query("SELECT * FROM avisos_usuario WHERE titulo LIKE 'Tu tarea%' AND mensaje LIKE 'Sin llave%'");
    expect(rows).toHaveLength(1);
    const { rows: [t] } = await db.query('SELECT aviso_vencimiento_para FROM tareas WHERE id = $1', [id]);
    expect(t.aviso_vencimiento_para).not.toBeNull();
  });
});

describe('Revisor par', () => {
  test('la plantilla de asignación como revisor le llega al revisor', async () => {
    const id = await nuevaTarea({ estado: cats.estadoCompletadoId });
    await notificar.tareaRevisorPar({ id }, Number(ana.id), Number(ana.id));
    expect(enviados()).toHaveLength(0); // no se le avisa a quien hizo la asignación
    await notificar.tareaRevisorPar({ id }, Number(ana.id), Number(beto.id));
    expect(enviados().map((c) => c.to)).toEqual(['ana@koop.test']);
    expect(enviados()[0]).toMatchObject({ etiqueta: 'Revisión entre pares' });
  });
});

describe('Aviso de prueba al mover una tarjeta del tablero', () => {
  async function tableroConColumna() {
    const t = await request(app).post('/api/kanban/tableros').set('Authorization', `Bearer ${anaToken}`).send({ nombre: 'Tablero de prueba' });
    const col = await request(app).post(`/api/kanban/tableros/${t.body.id}/columnas`).set('Authorization', `Bearer ${anaToken}`).send({ nombre: 'En revisión' });
    return { idTablero: t.body.id, idColumna: col.body.id };
  }

  afterEach(() => { process.env.CORREO_EVENTOS = TODOS_LOS_EVENTOS; });

  test('mover una tarjeta le manda un correo de prueba a quien la movió (y a nadie más)', async () => {
    const { idTablero, idColumna } = await tableroConColumna();
    const id = await nuevaTarea({ titulo: 'Tarjeta que se mueve' });
    const res = await request(app).post('/api/kanban/posiciones').set('Authorization', `Bearer ${anaToken}`)
      .send({ id_tablero: idTablero, id_columna: idColumna, tipo_entidad: 'tarea', id_tarea: id });
    expect(res.status).toBe(200);
    await esperar();
    const c = enviados();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ to: 'ana@koop.test', etiqueta: 'Prueba · Tablero' });
    expect(c[0].subject).toContain('Tarjeta que se mueve');
    expect(c[0].datos).toEqual(expect.arrayContaining([['Columna destino', 'En revisión']]));
  });

  test('con el evento "tablero" apagado no se manda nada y el movimiento se guarda igual', async () => {
    process.env.CORREO_EVENTOS = 'tarea_asignada';
    const { idTablero, idColumna } = await tableroConColumna();
    const id = await nuevaTarea({ titulo: 'Sin aviso' });
    const res = await request(app).post('/api/kanban/posiciones').set('Authorization', `Bearer ${anaToken}`)
      .send({ id_tablero: idTablero, id_columna: idColumna, tipo_entidad: 'tarea', id_tarea: id });
    expect(res.status).toBe(200);
    await esperar();
    expect(enviados()).toHaveLength(0);
  });
});

describe('Centro de notificaciones (el mismo aviso, dentro de la aplicación)', () => {
  const pedir = (token) => request(app).get('/api/avisos').set('Authorization', `Bearer ${token}`);

  test('cada correo deja su aviso a quien lo recibe, con título, enlace y sin leer', async () => {
    await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Aviso en la campana', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id) });
    await esperar();
    const res = await pedir(betoToken);
    expect(res.status).toBe(200);
    const aviso = res.body.items.find((a) => a.mensaje && a.mensaje.includes('Aviso en la campana'));
    expect(aviso).toMatchObject({ tipo: 'tarea_asignada', titulo: 'Te asignaron una tarea', enlace: '/admin/tareas', leido_at: null });
    expect(res.body.sin_leer).toBeGreaterThanOrEqual(1);
    // quien hizo la acción no recibe aviso de lo suyo
    const deAna = await pedir(anaToken);
    expect(deAna.body.items.some((a) => a.mensaje && a.mensaje.includes('Aviso en la campana'))).toBe(false);
  });

  test('el aviso se guarda aunque el correo falle', async () => {
    sendTemplated.mockRejectedValue(new Error('Resend caído'));
    await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Correo caído, aviso vivo', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id) });
    await esperar();
    const res = await pedir(betoToken);
    expect(res.body.items.some((a) => a.mensaje && a.mensaje.includes('Correo caído, aviso vivo'))).toBe(true);
  });

  test('se puede marcar uno como leído y todos como leídos; nadie toca los avisos de otro', async () => {
    const lista = (await pedir(betoToken)).body;
    const uno = lista.items[0];
    const ajeno = await request(app).put(`/api/avisos/${uno.id}/leer`).set('Authorization', `Bearer ${anaToken}`);
    expect(ajeno.status).toBe(404);
    expect((await pedir(betoToken)).body.items[0].leido_at).toBeNull();

    expect((await request(app).put(`/api/avisos/${uno.id}/leer`).set('Authorization', `Bearer ${betoToken}`)).status).toBe(200);
    const despues = (await pedir(betoToken)).body;
    expect(despues.items.find((a) => a.id === uno.id).leido_at).not.toBeNull();
    expect(despues.sin_leer).toBe(lista.sin_leer - 1);

    const todos = await request(app).put('/api/avisos/leer-todos').set('Authorization', `Bearer ${betoToken}`);
    expect(todos.status).toBe(200);
    expect((await pedir(betoToken)).body.sin_leer).toBe(0);
  });

  test('sin sesión no se ve nada', async () => {
    expect((await request(app).get('/api/avisos')).status).toBe(401);
  });
});

describe('Eventos apagados por defecto: cada uno se enciende a propósito', () => {
  afterEach(() => { process.env.CORREO_EVENTOS = TODOS_LOS_EVENTOS; });

  test('sin CORREO_EVENTOS no sale ningún correo ni aviso, y las acciones se hacen igual', async () => {
    process.env.CORREO_EVENTOS = '';
    const antes = (await db.query('SELECT COUNT(*)::int AS n FROM avisos_usuario')).rows[0].n;
    const tarea = await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Con todo apagado', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id) });
    expect(tarea.status).toBe(201);
    const cambio = await request(app).put(`/api/tareas/${tarea.body.id}`).set('Authorization', `Bearer ${betoToken}`).send({ id_estado_tarea: cats.estadoCompletadoId });
    expect(cambio.status).toBe(200);
    const exp = await request(app).post('/api/expedientes').set('Authorization', `Bearer ${anaToken}`)
      .send(datosExpediente(app.locals.comboId, { numero_de_expediente: 'KOOP-2026-95', id_cliente: clienteId }));
    expect(exp.status).toBe(201);
    await notificar.avisarTareasPorVencer();
    await esperar();
    expect(enviados()).toHaveLength(0);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM avisos_usuario')).rows[0].n).toBe(antes);
  });

  test('encender solo uno deja los demás apagados', async () => {
    process.env.CORREO_EVENTOS = 'tarea_asignada';
    const tarea = await request(app).post('/api/tareas').set('Authorization', `Bearer ${anaToken}`)
      .send({ titulo: 'Solo asignación', id_expediente: expedienteId, id_estado_tarea: cats.estadoPendienteId, id_usuario_asignado: Number(beto.id) });
    await request(app).put(`/api/tareas/${tarea.body.id}`).set('Authorization', `Bearer ${betoToken}`).send({ id_estado_tarea: cats.estadoCompletadoId });
    await esperar();
    expect(enviados().map((c) => c.etiqueta)).toEqual(['Nueva tarea']);
  });
});
