'use strict';
const fs = require('fs');
const path = require('path');
jest.mock('../../src/db/client', () => ({ getDb: jest.fn(), withUser: jest.fn() }));
jest.mock('../../src/services/ramaJudicial');
const client = require('../../src/db/client');
const ramaJudicial = require('../../src/services/ramaJudicial');
const { configurar } = require('../../src/repositories/seguimientoDiario');
const consultas = require('../../src/repositories/consultasExternas');
const { verificarTodos } = require('../../src/services/verificarRamaJudicial');
const migrationSeguimiento = fs.readFileSync(path.join(__dirname, '../../src/db/seguimiento-diario.sql'), 'utf8');
const migrationSistema = fs.readFileSync(path.join(__dirname, '../../src/db/sistema-usuario.sql'), 'utf8');
const migrationRamaErrores = fs.readFileSync(path.join(__dirname, '../../src/db/rama-errores.sql'), 'utf8');
const migrationHistorial = fs.readFileSync(path.join(__dirname, '../../src/db/historial-radicado.sql'), 'utf8');
const RAMA = 'Consulta de procesos Rama Judicial';
const SISTEMA_EMAIL = 'sistema.rama-judicial@koop.internal';
let db;
const lista = (a) => (a ? [a] : []); // el portal devuelve la lista de actuaciones

beforeAll(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  db = new PGlite();
  await db.waitReady;
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8'));
  await db.exec(migrationSeguimiento);
  await db.exec(migrationSistema);
  await db.exec(migrationRamaErrores);
  await db.exec(migrationHistorial);
  await db.exec(`INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Civil');
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'General');
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension) VALUES (1, 1, 1, 1);`);
}, 30000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  jest.clearAllMocks();
  client.getDb.mockResolvedValue(db);
  client.withUser.mockImplementation((id, fn) => db.transaction(fn));
  // 'clientes' se limpia con DELETE (no TRUNCATE): users.id_cliente referencia
  // clientes ON DELETE SET NULL, así que un TRUNCATE...CASCADE de clientes se
  // lleva por delante toda la tabla users — incluida la cuenta de sistema que
  // sistema-usuario.sql solo crea una vez en beforeAll. El id 1000 del admin
  // de prueba evita colisionar con el id (autogenerado, variable) de esa cuenta.
  await db.exec(`TRUNCATE seguimiento_diario, consulta_externa_diaria, radicado_actuacion_externa, expediente_radicado_publico, expediente RESTART IDENTITY CASCADE;
    DELETE FROM clientes;
    DELETE FROM users WHERE email <> '${SISTEMA_EMAIL}';
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1000, 'Admin', 'admin@test.com', 'hash');
    INSERT INTO clientes (id, nombre) VALUES (1, 'Cliente Uno');
    INSERT INTO expediente (id, id_cliente, numero_de_expediente, numero_radicado_despacho, id_usuario, id_tipo_proc_subtipo_proc_tipo_pre)
      VALUES (1, 1, 'KOOP-2026-1', '123', 1000, 1);
    INSERT INTO expediente_radicado_publico (id, id_expediente, organismo, numero_radicado)
      VALUES (1, 1, '${RAMA}', '123');
    SELECT setval(pg_get_serial_sequence('expediente_radicado_publico', 'id'), 1);`);
  await configurar('1', 'automatica', '1000');
});

test('genera el registro del dia con fecha de actuacion, actuacion y anotacion, a nombre del sistema', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({
    fechaActuacion: '2026-05-25', actuacion: 'Oficio Enviado Virtualmente', anotacion: 'RADICACION OFICIO 629',
  }));

  const resultado = await verificarTodos();
  expect(resultado).toMatchObject({ total: 1, revisados: 1, novedades: 1, registrados: 1, errores: [] });

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const filas = await consultas.findByFecha(hoy);
  expect(filas).toHaveLength(1);
  // Primera consulta del radicado y la actuación es de mayo (vieja): no hay con qué compararla y no es reciente → no es "nueva".
  expect(filas[0].resultado).toBe('sin_movimiento');
  expect(filas[0].observacion).toBe(
    'Generado automáticamente (Rama Judicial) — Fecha de actuación: 2026-05-25 — Actuación: Oficio Enviado Virtualmente — Anotación: RADICACION OFICIO 629'
  );
  const sistema = (await db.query(`SELECT id FROM users WHERE email = '${SISTEMA_EMAIL}'`)).rows[0];
  expect(String(filas[0].id_usuario)).toBe(String(sistema.id));
  expect(sistema).toBeTruthy();
  // La cuenta de sistema nunca debe servir para iniciar sesion.
  const activo = (await db.query(`SELECT active FROM users WHERE id = $1`, [sistema.id])).rows[0];
  expect(activo.active).toBe(false);
});

test('una segunda pasada el mismo dia sin cambios no duplica el registro', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({
    fechaActuacion: '2026-05-25', actuacion: 'Oficio Enviado Virtualmente', anotacion: 'RADICACION OFICIO 629',
  }));

  const primera = await verificarTodos();
  expect(primera.registrados).toBe(1);
  const segunda = await verificarTodos();
  expect(segunda.registrados).toBe(0);
  expect(segunda.novedades).toBe(0);

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  expect(await consultas.findByFecha(hoy)).toHaveLength(1);
});

test('una actuacion nueva genera una correccion aunque hoy ya tuviera registro', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValueOnce(lista({
    fechaActuacion: '2026-05-25', actuacion: 'Oficio Enviado Virtualmente', anotacion: 'RADICACION OFICIO 629',
  }));
  await verificarTodos();

  ramaJudicial.actuaciones.mockResolvedValueOnce(lista({
    fechaActuacion: '2026-05-26', actuacion: 'Auto admisorio', anotacion: 'NOTIFICACION POR ESTADO',
  }));
  const segunda = await verificarTodos();
  expect(segunda.registrados).toBe(1);
  expect(segunda.novedades).toBe(1);

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const filas = await consultas.findByFecha(hoy);
  expect(filas).toHaveLength(2);
  expect(filas[0].observacion).toContain('2026-05-26');
});

test('sin actuaciones en el portal igual genera el registro del dia como sin movimiento', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista(null));

  const resultado = await verificarTodos();
  expect(resultado).toMatchObject({ revisados: 1, novedades: 0, registrados: 1 });

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const filas = await consultas.findByFecha(hoy);
  expect(filas[0].resultado).toBe('sin_movimiento');
  expect(filas[0].observacion).toBe('Generado automáticamente (Rama Judicial) — sin actuaciones registradas en el portal.');
});

test('un radicado no encontrado en el portal no genera registro y queda en errores', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue(null);

  const resultado = await verificarTodos();
  expect(resultado.registrados).toBe(0);
  expect(resultado.errores).toHaveLength(1);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  expect(await consultas.findByFecha(hoy)).toHaveLength(0);
});

// ── "Actuación nueva" = solo lo que el sistema detecta nuevo; lo ya revisado no se repite ──
const diaBogota = (restarDias) => {
  const d = new Date(Date.now() - restarDias * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d);
};

test('una actuación ya conocida NO vuelve a salir como nueva, aunque sea de hace pocos días', async () => {
  const fecha = diaBogota(5);
  await db.query(`UPDATE expediente_radicado_publico SET ultima_fecha_actuacion_conocida = $1`, [fecha]);
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: fecha, actuacion: 'Auto', anotacion: 'x' }));

  const resultado = await verificarTodos();
  expect(resultado).toMatchObject({ novedades: 0, registrados: 1 });
  const filas = await consultas.findByFecha(diaBogota(0));
  expect(filas[0].resultado).toBe('sin_movimiento');
});

test('un día después, la misma actuación sigue como "sin movimiento": solo la primera vez es nueva', async () => {
  const fecha = diaBogota(1);
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: fecha, actuacion: 'Auto', anotacion: 'x' }));

  await verificarTodos(); // primera consulta del radicado: reciente → nueva
  expect((await consultas.findByFecha(diaBogota(0)))[0].resultado).toBe('actuacion_nueva');

  // "mañana": se borra el registro de hoy y se vuelve a consultar con la misma actuación
  await db.query(`DELETE FROM consulta_externa_diaria`);
  await verificarTodos();
  const filas = await consultas.findByFecha(diaBogota(0));
  expect(filas).toHaveLength(1);
  expect(filas[0].resultado).toBe('sin_movimiento');
});

test('la PRIMERA consulta de un radicado: reciente (≤ 10 días) sale nueva; vieja no', async () => {
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: diaBogota(5), actuacion: 'Auto', anotacion: 'x' }));
  await verificarTodos();
  expect((await consultas.findByFecha(diaBogota(0)))[0].resultado).toBe('actuacion_nueva');

  await db.query(`DELETE FROM consulta_externa_diaria`);
  await db.query(`UPDATE expediente_radicado_publico SET ultima_fecha_actuacion_conocida = NULL`);
  ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: diaBogota(11), actuacion: 'Auto viejo', anotacion: 'x' }));
  await verificarTodos();
  expect((await consultas.findByFecha(diaBogota(0)))[0].resultado).toBe('sin_movimiento');
});

test('una actuación que el sistema no tenía sale como nueva aunque ya hubiera un registro hoy', async () => {
  const antes = diaBogota(3);
  await db.query(`UPDATE expediente_radicado_publico SET ultima_fecha_actuacion_conocida = $1`, [antes]);
  const rp = (await db.query(`SELECT id FROM expediente_radicado_publico LIMIT 1`)).rows[0];
  const sistema = (await db.query(`SELECT id FROM users WHERE email = '${SISTEMA_EMAIL}'`)).rows[0];
  await consultas.create({ id_radicado_publico: rp.id, resultado: 'sin_movimiento', observacion: 'previo' }, sistema.id);
  ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
  ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: diaBogota(0), actuacion: 'Auto nuevo', anotacion: 'y' }));

  const primera = await verificarTodos();
  expect(primera).toMatchObject({ novedades: 1, registrados: 1 });
  expect((await verificarTodos()).registrados).toBe(0); // y no se repite
  const filas = await consultas.findByFecha(diaBogota(0));
  expect(filas).toHaveLength(2);
  expect(filas[0].resultado).toBe('actuacion_nueva');
});

test('el límite de 10 días (solo para la primera consulta) es inclusivo, y una fecha futura no cuenta', async () => {
  const { esActuacionReciente } = require('../../src/services/verificarRamaJudicial');
  expect(esActuacionReciente('2026-10-05', '2026-10-05')).toBe(true);
  expect(esActuacionReciente('2026-09-25', '2026-10-05')).toBe(true);
  expect(esActuacionReciente('2026-09-24', '2026-10-05')).toBe(false);
  expect(esActuacionReciente('2026-10-06', '2026-10-05')).toBe(false);
  expect(esActuacionReciente(null, '2026-10-05')).toBe(false);
});

// Historial del portal: se guarda TODA la lista de actuaciones (no solo la última), sin repetir, y lo que ya existía al
// empezar a vigilar el radicado queda marcado como carga inicial (no es novedad).
describe('historial del portal y del radicado', () => {
  const ANTIGUA = { fechaActuacion: '2025-01-10T00:00:00', actuacion: 'Radicación', anotacion: 'ACTA DE REPARTO' };
  const MEDIA = { fechaActuacion: '2025-03-02T00:00:00', actuacion: 'Auto admite', anotacion: 'SE ADMITE' };
  const filas = async () => (await db.query('SELECT fecha_actuacion::text AS f, actuacion, carga_inicial FROM radicado_actuacion_externa ORDER BY fecha_actuacion')).rows;

  test('guarda toda la lista la primera vez (carga inicial) y no repite en la siguiente pasada', async () => {
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValue([MEDIA, ANTIGUA]);
    await verificarTodos();
    expect(await filas()).toEqual([
      { f: '2025-01-10', actuacion: 'Radicación', carga_inicial: true },
      { f: '2025-03-02', actuacion: 'Auto admite', carga_inicial: true },
    ]);
    await verificarTodos();
    expect(await filas()).toHaveLength(2);
  });

  test('una actuación que aparece después se guarda como novedad (no es carga inicial)', async () => {
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValueOnce([ANTIGUA]);
    await verificarTodos();
    ramaJudicial.actuaciones.mockResolvedValueOnce([MEDIA, ANTIGUA]);
    await verificarTodos();
    const r = await filas();
    expect(r.find((x) => x.actuacion === 'Radicación').carga_inicial).toBe(true);
    expect(r.find((x) => x.actuacion === 'Auto admite').carga_inicial).toBe(false);
  });

  test('el historial reúne seguimiento, revisiones y actuaciones del portal de todas las páginas del mismo radicado', async () => {
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValue([MEDIA, ANTIGUA]);
    await verificarTodos();
    // el mismo radicado también se revisa a mano en SIUGJ
    await db.query(`INSERT INTO expediente_radicado_publico (id, id_expediente, organismo, numero_radicado) VALUES (2, 1, 'SIUGJ', '123')`);
    await db.query(`INSERT INTO seguimiento_diario (id_radicado_publico, modalidad, id_usuario) VALUES (2, 'manual', 1000)`);
    await db.query(`INSERT INTO consulta_externa_diaria (id_expediente, id_radicado_publico, numero_radicado, portal_consultado, fecha_consulta, resultado, observacion, id_usuario)
      VALUES (1, 2, '123', 'SIUGJ', current_date, 'sin_movimiento', 'Revisado a mano', 1000)`);

    const h = await consultas.historialDeRadicado(1);
    expect(h.radicado).toMatchObject({ numero_radicado: '123', numero_de_expediente: 'KOOP-2026-1', nombre_cliente: 'Cliente Uno' });
    expect(h.paginas.map((p) => p.organismo).sort()).toEqual(['Consulta de procesos Rama Judicial', 'SIUGJ']);
    expect(h.seguimientos.map((s) => s.organismo).sort()).toEqual(['Consulta de procesos Rama Judicial', 'SIUGJ']);
    // la revisión del sistema (Rama) y la manual (SIUGJ), cada una con su página
    expect(h.revisiones.map((r) => r.portal_consultado).sort()).toEqual(['Consulta de procesos Rama Judicial', 'SIUGJ']);
    expect(h.revisiones.find((r) => r.portal_consultado === 'SIUGJ')).toMatchObject({ es_sistema: false, nombre_usuario: 'Admin', observacion: 'Revisado a mano' });
    expect(h.revisiones.find((r) => r.portal_consultado !== 'SIUGJ').es_sistema).toBe(true);
    // lo que mostró el portal, más reciente primero
    expect(h.movimientos.map((m) => m.actuacion)).toEqual(['Auto admite', 'Radicación']);
  });

  test('un radicado inexistente → 404', async () => {
    await expect(consultas.historialDeRadicado(987654)).rejects.toMatchObject({ status: 404 });
  });
});

// ── Repeticiones: la regla de los 10 días repite la misma actuación cada día; solo la primera vez es novedad ──
describe('repeticiones de "Actuación nueva"', () => {
  const OBS = (fecha) => `Generado automáticamente (Rama Judicial) — Fecha de actuación: ${fecha} — Actuación: Fijacion estado — Anotación: Actuación registrada`;
  const sistemaId = async () => (await db.query(`SELECT id FROM users WHERE email = '${SISTEMA_EMAIL}'`)).rows[0].id;
  const filasDe = async (dia) => (await consultas.findByFecha(dia)).filter((f) => f.resultado === 'actuacion_nueva');

  test('la primera vez que se ve una actuación reciente es novedad real (no es repetición)', async () => {
    const fecha = diaBogota(2);
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: fecha, actuacion: 'Fijacion estado', anotacion: 'Actuación registrada' }));

    const r = await verificarTodos();
    expect(r.novedades).toBe(1);
    const [fila] = await filasDe(diaBogota(0));
    expect(fila.repeticion).toBe(false);
  });

  test('al día siguiente la misma actuación YA NO sale como "Actuación nueva" (ni siquiera como repetición)', async () => {
    const fecha = diaBogota(2);
    const rp = (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
    // Ayer ya se había visto por primera vez.
    await db.query(`INSERT INTO consulta_externa_diaria (id_expediente, id_radicado_publico, numero_radicado, portal_consultado, fecha_consulta, resultado, observacion, id_usuario)
      VALUES (1, $1, '123', '${RAMA}', $2, 'actuacion_nueva', $3, $4)`, [rp.id, diaBogota(1), OBS(fecha), await sistemaId()]);
    await db.query('UPDATE expediente_radicado_publico SET ultima_fecha_actuacion_conocida = $1', [fecha]);
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: fecha, actuacion: 'Fijacion estado', anotacion: 'Actuación registrada' }));

    const r = await verificarTodos();
    expect(r).toMatchObject({ novedades: 0, registrados: 1 });
    // hoy queda "sin movimiento": ya se revisó ayer y no apareció nada nuevo
    expect(await filasDe(diaBogota(0))).toHaveLength(0);
    expect((await consultas.findByFecha(diaBogota(0)))[0].resultado).toBe('sin_movimiento');
    // lo de ayer (la novedad real) no cambia
    const [ayer] = await filasDe(diaBogota(1));
    expect(ayer.repeticion).toBe(false);
  });

  test('una actuación distinta después de las repeticiones vuelve a ser novedad', async () => {
    const rp = (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
    await db.query('UPDATE expediente_radicado_publico SET ultima_fecha_actuacion_conocida = $1', [diaBogota(2)]);
    ramaJudicial.buscarPorRadicado.mockResolvedValue({ idProceso: 999 });
    ramaJudicial.actuaciones.mockResolvedValue(lista({ fechaActuacion: diaBogota(0), actuacion: 'Auto nuevo', anotacion: 'otro' }));

    const r = await verificarTodos();
    expect(r.novedades).toBe(1);
    const [fila] = await filasDe(diaBogota(0));
    expect(fila.repeticion).toBe(false);
    expect(rp).toBeTruthy();
  });

  test('un registro hecho a mano nunca queda como repetición, aunque pida marcarlo desde la API', async () => {
    const rp = (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
    await consultas.create({ id_radicado_publico: rp.id, resultado: 'actuacion_nueva', observacion: 'a mano' }, 1000);
    const [fila] = await filasDe(diaBogota(0));
    expect(fila.repeticion).toBe(false);
  });

  test('las métricas cuentan la actuación nueva una sola vez, no una por día de repetición', async () => {
    const fecha = diaBogota(2);
    const rp = (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
    const ins = (dia, repeticion) => db.query(`INSERT INTO consulta_externa_diaria
      (id_expediente, id_radicado_publico, numero_radicado, portal_consultado, fecha_consulta, resultado, observacion, id_usuario, repeticion)
      VALUES (1, $1, '123', '${RAMA}', $2, 'actuacion_nueva', $3, 1000, $4)`, [rp.id, dia, OBS(fecha), repeticion]);
    await ins(diaBogota(3), false);
    await ins(diaBogota(2), true);
    await ins(diaBogota(1), true);
    await ins(diaBogota(0), true);

    const metricas = require('../../src/repositories/metricas');
    const { consultas: c } = await metricas.obtener({ meses: 2 });
    expect(c.resultados_30d.find((x) => x.nombre === 'actuacion_nueva').total).toBe(1);
    expect(c.actuaciones_nuevas_por_mes.reduce((s, m) => s + Number(m.total ?? m.valor ?? 0), 0)).toBe(1);
  });
});

// La migración rellena lo que ya estaba guardado cuando se crea la columna (una sola vez).
test('la migración marca como repetición las filas ya guardadas con la misma actuación, y deja intacta la primera', async () => {
  await db.exec('ALTER TABLE consulta_externa_diaria DROP COLUMN repeticion');
  const rp = (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
  const ins = (dia, resultado, obs) => db.query(`INSERT INTO consulta_externa_diaria
    (id_expediente, id_radicado_publico, numero_radicado, fecha_consulta, resultado, observacion, id_usuario)
    VALUES (1, $1, '123', $2, $3, $4, 1000)`, [rp.id, dia, resultado, obs]);
  await ins('2026-10-22', 'actuacion_nueva', 'misma');
  await ins('2026-10-23', 'actuacion_nueva', 'misma');
  await ins('2026-10-26', 'actuacion_nueva', 'misma');
  await ins('2026-10-24', 'actuacion_nueva', 'otra distinta');
  await ins('2026-10-25', 'sin_movimiento', 'misma');

  await db.exec(migrationHistorial);
  const { rows } = await db.query('SELECT fecha_consulta::text AS f, resultado, repeticion FROM consulta_externa_diaria ORDER BY fecha_consulta');
  expect(rows).toEqual([
    { f: '2026-10-22', resultado: 'actuacion_nueva', repeticion: false },
    { f: '2026-10-23', resultado: 'actuacion_nueva', repeticion: true },
    { f: '2026-10-24', resultado: 'actuacion_nueva', repeticion: false },
    { f: '2026-10-25', resultado: 'sin_movimiento', repeticion: false },
    { f: '2026-10-26', resultado: 'actuacion_nueva', repeticion: true },
  ]);

  // Correrla otra vez no pisa lo registrado después (idempotente).
  await db.query(`UPDATE consulta_externa_diaria SET repeticion = false WHERE fecha_consulta = '2026-10-26'`);
  await db.exec(migrationHistorial);
  expect((await db.query(`SELECT repeticion FROM consulta_externa_diaria WHERE fecha_consulta = '2026-10-26'`)).rows[0].repeticion).toBe(false);
});

// Panel del escritorio: las actuaciones NUEVAS de la semana, cada una una sola vez (con el día en que se detectó).
describe('actuaciones nuevas de la semana', () => {
  const rp = async () => (await db.query('SELECT id FROM expediente_radicado_publico LIMIT 1')).rows[0];
  const ins = async (dia, { resultado = 'actuacion_nueva', obs, repeticion = false } = {}) => db.query(
    `INSERT INTO consulta_externa_diaria (id_expediente, id_radicado_publico, numero_radicado, portal_consultado, fecha_consulta, resultado, observacion, id_usuario, repeticion)
     VALUES (1, $1, '123', '${RAMA}', $2, $3, $4, 1000, $5)`, [(await rp()).id, dia, resultado, obs, repeticion]);

  test('trae las de la semana, una vez cada una, con el día en que se detectó', async () => {
    await ins(diaBogota(2), { obs: 'Actuación A' });
    await ins(diaBogota(1), { obs: 'Actuación A', repeticion: true });   // repetición de la A: no cuenta
    await ins(diaBogota(0), { obs: 'Actuación B' });
    await ins(diaBogota(0), { resultado: 'sin_movimiento', obs: 'nada' }); // no es una actuación nueva
    const filas = await consultas.actuacionesNuevas({ dias: 7 });
    expect(filas.map((f) => f.observacion)).toEqual(['Actuación B', 'Actuación A']);
    expect(filas[1].fecha_consulta).toBe(diaBogota(2));
    expect(filas[0]).toMatchObject({ numero_de_expediente: 'KOOP-2026-1', nombre_cliente: 'Cliente Uno', numero_radicado: '123' });
  });

  test('una actuación detectada hace más de una semana ya no sale, aunque se repita hoy', async () => {
    await ins(diaBogota(9), { obs: 'Vieja' });
    await ins(diaBogota(0), { obs: 'Vieja' });                  // el mismo texto: la primera vez fue hace 9 días
    await ins(diaBogota(6), { obs: 'En el límite' });           // hoy y los 6 anteriores = 7 días
    await ins(diaBogota(7), { obs: 'Fuera por un día' });
    const filas = await consultas.actuacionesNuevas({ dias: 7 });
    expect(filas.map((f) => f.observacion)).toEqual(['En el límite']);
  });

  test('sin actuaciones nuevas devuelve la lista vacía', async () => {
    expect(await consultas.actuacionesNuevas({ dias: 7 })).toEqual([]);
  });
});
