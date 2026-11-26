'use strict';
/**
 * Seguridad de datos contra Postgres real (PGlite): lo que el cliente del portal
 * y cada abogado pueden leer se decide en SQL, así que se prueba aquí y no con
 * repositorios simulados.
 */

process.env.ACCESS_TOKEN_SECRET  = 'test-int-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const { getDb } = require('../../src/db/client');
const clientes    = require('../../src/repositories/clientes');
const tareas      = require('../../src/repositories/tareas');
const audiencias  = require('../../src/repositories/audiencias');
const actuaciones = require('../../src/repositories/actuaciones');
const calendario  = require('../../src/repositories/calendario');
const financiero  = require('../../src/repositories/financiero');
const kanban      = require('../../src/repositories/kanban');
const radicadosPublicos = require('../../src/repositories/radicadosPublicos');
const { seedRoles, seedUser, assignRole, seedMateria, seedTipoActuacion } = require('../functional/helpers');

let abogadoId, otroId, comboId, tipoActuacionId, estadoPendienteId;
let clienteId, expedienteId, expedienteOtroId;

beforeAll(async () => {
  const db = await getDb();
  const roles = await seedRoles(db);
  ({ comboId } = await seedMateria(db));
  ({ tipoActuacionId } = await seedTipoActuacion(db));

  const abogado = await seedUser(db, { nombre: 'Abogada Seg', email: 'abogada-seg@test.com', password: 'Pass1!' });
  const otro    = await seedUser(db, { nombre: 'Otro Seg', email: 'otro-seg@test.com', password: 'Pass1!' });
  await assignRole(db, abogado.id, roles.lawyerRoleId);
  await assignRole(db, otro.id, roles.lawyerRoleId);
  abogadoId = Number(abogado.id);
  otroId = Number(otro.id);

  await db.query(`INSERT INTO estado_proceso (nombre) VALUES ('Activo') ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO estado_tarea (nombre) VALUES ('Pendiente') ON CONFLICT DO NOTHING`);
  const { rows: [ep] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Pendiente'`);
  estadoPendienteId = Number(ep.id);

  const cliente = await clientes.create({ nombre: 'Cliente Seguridad' }, abogadoId);
  clienteId = Number(cliente.id);
  const { rows: [e1] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_cliente, id_tipo_proc_subtipo_proc_tipo_pre)
     VALUES ($1,'SEG-1',$2,$3) RETURNING id`, [abogadoId, clienteId, comboId]);
  const { rows: [e2] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre)
     VALUES ($1,'SEG-2',$2) RETURNING id`, [otroId, comboId]);
  expedienteId = Number(e1.id);
  expedienteOtroId = Number(e2.id);
}, 30000);

// ─── Resumen financiero ────────────────────────────────────────────────────

describe('financiero.getResumen: cada monto se cuenta una sola vez', () => {
  let exp;

  beforeAll(async () => {
    const db = await getDb();
    const { rows: [e] } = await db.query(
      `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre)
       VALUES ($1,'SEG-FIN',$2) RETURNING id`, [abogadoId, comboId]);
    exp = Number(e.id);

    // 2 honorarios, 3 pagos, 2 gastos: con el JOIN cruzado los honorarios se contaban 3x2 veces.
    await financiero.createHonorario({ id_expediente: exp, modalidad: 'fijo', monto_total_pactado: 1000 }, abogadoId);
    await financiero.createHonorario({ id_expediente: exp, modalidad: 'fijo', monto_total_pactado: 500 }, abogadoId);
    await financiero.createPago({ id_expediente: exp, fecha_pago: '2026-01-01', monto: 100, estado: 'confirmado' }, abogadoId);
    await financiero.createPago({ id_expediente: exp, fecha_pago: '2026-01-02', monto: 200 }, abogadoId);
    await financiero.createPago({ id_expediente: exp, fecha_pago: '2026-01-03', monto: 50, estado: 'rechazado' }, abogadoId);
    await financiero.createPago({ id_expediente: exp, fecha_pago: '2026-01-04', monto: 70, estado: 'pendiente' }, abogadoId);
    await financiero.createGasto({ id_expediente: exp, fecha_gasto: '2026-01-05', monto: 30 }, abogadoId);
    await financiero.createGasto({ id_expediente: exp, fecha_gasto: '2026-01-06', monto: 40 }, abogadoId);
  });

  test('suma lo pactado una vez, y solo cuenta pagos recibidos (no rechazados ni pendientes)', async () => {
    const r = await financiero.getResumen(exp);
    expect(Number(r.total_honorarios)).toBe(1500);
    expect(Number(r.total_pagado)).toBe(300); // 100 confirmado + 200 sin estado; sin 50 rechazado ni 70 pendiente
    expect(Number(r.total_gastos)).toBe(70);
  });

  test('un expediente sin movimientos da ceros', async () => {
    const r = await financiero.getResumen(expedienteOtroId);
    expect(Number(r.total_honorarios)).toBe(0);
    expect(Number(r.total_pagado)).toBe(0);
    expect(Number(r.total_gastos)).toBe(0);
  });

  test('las listas se acotan a los expedientes indicados (id_expediente_in)', async () => {
    const soloOtro = await financiero.findHonorarios({ id_expediente_in: [expedienteOtroId] });
    expect(soloOtro).toHaveLength(0);
    const conMio = await financiero.findPagos({ id_expediente_in: [exp] });
    expect(conMio.length).toBeGreaterThanOrEqual(3);
    expect(conMio.every((p) => Number(p.id_expediente) === exp)).toBe(true);
    const gastos = await financiero.findGastos({ id_expediente_in: [expedienteId] });
    expect(gastos).toHaveLength(0);
  });
});

// ─── Actuaciones visibles para el cliente ──────────────────────────────────

describe('actuaciones.visible_cliente (migración visibilidad-cliente.sql)', () => {
  test('por defecto una actuación nace oculta para el cliente', async () => {
    const a = await actuaciones.create({
      id_expediente: expedienteId, fecha: '2026-05-01', id_tipo_actuacion: tipoActuacionId, titulo: 'Interna',
    }, abogadoId);
    expect(a.visible_cliente).toBe(false);
  });

  test('con solo_visibles_cliente el cliente recibe únicamente las compartidas', async () => {
    await actuaciones.create({
      id_expediente: expedienteId, fecha: '2026-05-02', id_tipo_actuacion: tipoActuacionId,
      titulo: 'Compartida', visible_cliente: true,
    }, abogadoId);

    const todas = await actuaciones.findAll({ id_expediente: expedienteId });
    const visibles = await actuaciones.findAll({ id_expediente: expedienteId, solo_visibles_cliente: true });
    expect(todas.map((a) => a.titulo)).toEqual(expect.arrayContaining(['Interna', 'Compartida']));
    expect(visibles.map((a) => a.titulo)).toEqual(['Compartida']);
  });

  test('el equipo puede compartir una actuación existente', async () => {
    const [interna] = (await actuaciones.findAll({ id_expediente: expedienteId })).filter((a) => a.titulo === 'Interna');
    const actualizada = await actuaciones.update(interna.id, { visible_cliente: true }, abogadoId);
    expect(actualizada.visible_cliente).toBe(true);
  });
});

// ─── Agenda del cliente ────────────────────────────────────────────────────

describe('calendario.findAgenda: lo que ve el cliente y cada abogado', () => {
  const FECHA = '2027-04-20';
  let tareaId;

  beforeAll(async () => {
    const tarea = await tareas.create({
      titulo: 'Presionar al cliente por el pago', id_expediente: expedienteId,
      id_estado_tarea: estadoPendienteId, fecha_limite: FECHA,
    }, abogadoId);
    tareaId = Number(tarea.id);
    await audiencias.create({
      id_expediente: expedienteId, tipo_audiencia: 'Inicial', fecha_programada: `${FECHA}T15:00:00Z`,
      id_usuario_responsable: abogadoId, observaciones: 'estrategia interna', asistentes: 'Dr. Reservado',
    }, abogadoId);
    await calendario.createEvento({
      tipo: 'reunion', titulo: 'Reunión del caso', fecha: FECHA, id_expediente: expedienteId,
      id_usuario_responsable: abogadoId,
    }, abogadoId);
    await calendario.createEvento({
      tipo: 'reunion', titulo: 'Reunión del caso ajeno', fecha: FECHA, id_expediente: expedienteOtroId,
      id_usuario_responsable: otroId,
    }, otroId);
  });

  test('el cliente NO ve las tareas internas en su agenda', async () => {
    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: clienteId });
    expect(agenda.some((i) => i.tipo === 'tarea')).toBe(false);
    expect(JSON.stringify(agenda)).not.toContain('Presionar al cliente');
    expect(agenda.map((i) => i.tipo)).toEqual(expect.arrayContaining(['audiencia']));
  });

  test('la audiencia del cliente no trae las notas internas', async () => {
    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: clienteId });
    const aud = agenda.find((i) => i.tipo === 'audiencia');
    expect(aud.titulo).toBe('Inicial');
    expect(aud.raw).not.toHaveProperty('observaciones');
    expect(aud.raw).not.toHaveProperty('asistentes');
    expect(JSON.stringify(agenda)).not.toContain('estrategia interna');
  });

  test('el equipo sí ve la tarea y las notas de la audiencia', async () => {
    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_expediente: expedienteId });
    expect(agenda.some((i) => i.tipo === 'tarea' && Number(i.id) === tareaId)).toBe(true);
    expect(agenda.find((i) => i.tipo === 'audiencia').raw.observaciones).toBe('estrategia interna');
  });

  test('un abogado con id_expediente_in solo ve su expediente (tareas, audiencias y reuniones)', async () => {
    const agenda = await calendario.findAgenda({
      fecha_desde: FECHA, fecha_hasta: FECHA, id_expediente_in: [expedienteId],
    });
    expect(agenda.length).toBeGreaterThanOrEqual(3);
    expect(agenda.every((i) => !i.id_expediente || Number(i.id_expediente) === expedienteId)).toBe(true);
    expect(agenda.some((i) => i.titulo === 'Reunión del caso ajeno')).toBe(false);
  });
});

// ─── Kanban: acceso a un tablero ───────────────────────────────────────────

describe('kanban.tieneAccesoTablero', () => {
  let privado, publico, compartido;
  let colPrivada, posicionId;

  beforeAll(async () => {
    privado = Number((await kanban.createTablero({ nombre: 'Privado' }, abogadoId)).id);
    publico = Number((await kanban.createTablero({ nombre: 'Público', es_publico: true }, abogadoId)).id);
    compartido = Number((await kanban.createTablero({ nombre: 'Compartido' }, abogadoId)).id);
    await kanban.addUsuarioTablero(compartido, otroId, abogadoId);
    colPrivada = Number((await kanban.createColumna({ id_tablero: privado, nombre: 'Por hacer', orden: 1 }, abogadoId)).id);
    const pos = await kanban.upsertPosicion({ id_tablero: privado, id_columna: colPrivada, tipo_entidad: 'tarea', id_tarea: null }, abogadoId)
      .catch(() => null);
    posicionId = pos ? Number(pos.id) : null;
  });

  test('el propietario siempre entra', async () => {
    expect(await kanban.tieneAccesoTablero(privado, abogadoId)).toBe(true);
  });

  test('otra persona no entra a un tablero privado', async () => {
    expect(await kanban.tieneAccesoTablero(privado, otroId)).toBe(false);
  });

  test('un tablero público lo ve cualquiera del equipo', async () => {
    expect(await kanban.tieneAccesoTablero(publico, otroId)).toBe(true);
  });

  test('un tablero compartido lo ve quien fue invitado', async () => {
    expect(await kanban.tieneAccesoTablero(compartido, otroId)).toBe(true);
  });

  test('un tablero eliminado ya no da acceso a nadie', async () => {
    await kanban.softDeleteTablero(publico, abogadoId);
    expect(await kanban.tieneAccesoTablero(publico, otroId)).toBe(false);
    expect(await kanban.tieneAccesoTablero(publico, abogadoId)).toBe(false);
  });

  test('de una columna y de una posición se llega a su tablero', async () => {
    expect(Number((await kanban.findColumnaById(colPrivada)).id_tablero)).toBe(privado);
    if (posicionId) expect(Number(await kanban.findTableroIdDePosicion(posicionId))).toBe(privado);
    expect(await kanban.findTableroIdDePosicion(999999)).toBeNull();
  });
});

// ─── Radicados públicos ────────────────────────────────────────────────────

describe('radicadosPublicos.findById', () => {
  test('devuelve el expediente al que pertenece (para no borrar el de otro)', async () => {
    const rad = await radicadosPublicos.create(expedienteId, { organismo: 'Rama Judicial', numero_radicado: '11001400300120260099900' }, abogadoId);
    const encontrado = await radicadosPublicos.findById(rad.id);
    expect(Number(encontrado.id_expediente)).toBe(expedienteId);
    expect(await radicadosPublicos.findById(999999)).toBeNull();
  });
});

// ─── Notificaciones judiciales ─────────────────────────────────────────────

describe('notificaciones: listas acotadas a los expedientes propios', () => {
  const notificaciones = require('../../src/repositories/notificaciones');

  beforeAll(async () => {
    const db = await getDb();
    await db.query(`INSERT INTO tipo_notificacion (nombre) VALUES ('Personal') ON CONFLICT DO NOTHING`);
    await db.query(`INSERT INTO medio_notificacion (nombre) VALUES ('Correo') ON CONFLICT DO NOTHING`);
    const { rows: [t] } = await db.query(`SELECT id FROM tipo_notificacion WHERE nombre = 'Personal'`);
    const { rows: [m] } = await db.query(`SELECT id FROM medio_notificacion WHERE nombre = 'Correo'`);
    const vence = new Date(Date.now() + 2 * 86400000).toISOString();
    for (const idExp of [expedienteId, expedienteOtroId]) {
      await notificaciones.create({
        id_expediente: idExp, id_tipo_notificacion: t.id, id_medio_notificacion: m.id, fecha_vencimiento: vence,
      }, abogadoId);
    }
  });

  test('findAll con id_expediente_in solo trae las de esos expedientes', async () => {
    const rows = await notificaciones.findAll({ id_expediente_in: [expedienteId] });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((n) => Number(n.id_expediente) === expedienteId)).toBe(true);
  });

  test('findProximasVencer con id_expediente_in no trae las de otro abogado', async () => {
    const todas = await notificaciones.findProximasVencer(7);
    const mias = await notificaciones.findProximasVencer(7, { id_expediente_in: [expedienteId] });
    expect(todas.some((n) => Number(n.id_expediente) === expedienteOtroId)).toBe(true);
    expect(mias.length).toBeGreaterThanOrEqual(1);
    expect(mias.every((n) => Number(n.id_expediente) === expedienteId)).toBe(true);
  });
});

// ─── Delegar tareas ────────────────────────────────────────────────────────

describe('tareas.findAll con alcance: mis expedientes + lo que me asignaron', () => {
  let tareaPropia, tareaDelegada, tareaAjena;

  beforeAll(async () => {
    // expedienteId es de abogadoId; expedienteOtroId es de otroId.
    tareaPropia = Number((await tareas.create({ titulo: 'Propia', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId }, abogadoId)).id);
    tareaDelegada = Number((await tareas.create({
      titulo: 'Delegada por el colega', id_expediente: expedienteOtroId, id_estado_tarea: estadoPendienteId, id_usuario_asignado: abogadoId,
    }, otroId)).id);
    tareaAjena = Number((await tareas.create({ titulo: 'Ajena', id_expediente: expedienteOtroId, id_estado_tarea: estadoPendienteId }, otroId)).id);
  });

  test('ve las de sus expedientes y la que le delegaron, pero no las ajenas', async () => {
    const alcance = { ids_expediente: [expedienteId], id_usuario: abogadoId };
    const ids = (await tareas.findAll({ alcance, limit: 500 })).map((t) => Number(t.id));
    expect(ids).toEqual(expect.arrayContaining([tareaPropia, tareaDelegada]));
    expect(ids).not.toContain(tareaAjena);
  });

  test('el total (count) usa los mismos filtros que la lista', async () => {
    const alcance = { ids_expediente: [expedienteId], id_usuario: abogadoId };
    const lista = await tareas.findAll({ alcance, limit: 500 });
    expect(await tareas.count({ alcance })).toBe(lista.length);
    // y con un filtro de estado también
    expect(await tareas.count({ alcance, id_estado_tarea: estadoPendienteId })).toBe(
      (await tareas.findAll({ alcance, id_estado_tarea: estadoPendienteId, limit: 500 })).length,
    );
  });

  test('sin ser dueño de ningún expediente, solo ve lo que le asignaron', async () => {
    const ids = (await tareas.findAll({ alcance: { ids_expediente: [], id_usuario: abogadoId }, limit: 500 })).map((t) => Number(t.id));
    expect(ids).toContain(tareaDelegada);
    expect(ids).not.toContain(tareaPropia);
  });
});

// ─── Audiencias: la hora escrita es hora de Colombia ───────────────────────

describe('audiencias.fecha_programada: una hora sin zona es hora de Colombia', () => {
  test('09:00 escrito en el formulario queda como 14:00 UTC (no 09:00 UTC = 4 a. m. en Colombia)', async () => {
    const a = await audiencias.create({
      id_expediente: expedienteId, tipo_audiencia: 'Hora Colombia', fecha_programada: '2027-06-10T09:00:00',
    }, abogadoId);
    expect(new Date(a.fecha_programada).toISOString()).toBe('2027-06-10T14:00:00.000Z');
  });

  test('al reprogramar con otra hora sin zona pasa lo mismo', async () => {
    const a = await audiencias.create({ id_expediente: expedienteId, tipo_audiencia: 'Reprogramar', fecha_programada: '2027-06-10T09:00:00' }, abogadoId);
    const r = await audiencias.update(a.id, { fecha_programada: '2027-06-11T16:30' }, abogadoId);
    expect(new Date(r.fecha_programada).toISOString()).toBe('2027-06-11T21:30:00.000Z');
  });

  test('un instante con zona (como manda un ISO con Z) se guarda tal cual', async () => {
    const a = await audiencias.create({ id_expediente: expedienteId, tipo_audiencia: 'Con zona', fecha_programada: '2027-06-10T14:00:00.000Z' }, abogadoId);
    expect(new Date(a.fecha_programada).toISOString()).toBe('2027-06-10T14:00:00.000Z');
  });

  test('la próxima fecha sigue la misma regla', async () => {
    const a = await audiencias.create({
      id_expediente: expedienteId, tipo_audiencia: 'Con proxima', fecha_programada: '2027-06-10T09:00:00', proxima_fecha: '2027-07-01T08:00:00',
    }, abogadoId);
    expect(new Date(a.proxima_fecha).toISOString()).toBe('2027-07-01T13:00:00.000Z');
  });
});

// ─── Kanban: columnas y tarjetas ────────────────────────────────────────────

describe('Kanban: gestionar columnas y tarjetas fantasma', () => {
  let tablero;

  beforeAll(async () => {
    tablero = Number((await kanban.createTablero({ nombre: 'Gestion Int' }, abogadoId)).id);
  });

  test('sin indicar orden, la columna nueva va al final', async () => {
    const a = await kanban.createColumna({ id_tablero: tablero, nombre: 'A' }, abogadoId);
    const b = await kanban.createColumna({ id_tablero: tablero, nombre: 'B' }, abogadoId);
    const c = await kanban.createColumna({ id_tablero: tablero, nombre: 'C' }, abogadoId);
    expect([Number(a.orden), Number(b.orden), Number(c.orden)]).toEqual([0, 1, 2]);
  });

  test('tras eliminar una columna, crear otra sin orden no choca con el índice único', async () => {
    const cols = await kanban.findColumnas(tablero);
    await kanban.softDeleteColumna(cols[cols.length - 1].id, abogadoId); // elimina la de orden 2
    const nueva = await kanban.createColumna({ id_tablero: tablero, nombre: 'D' }, abogadoId);
    expect(Number(nueva.orden)).toBe(3); // no reutiliza el 2 (sigue ocupado por la eliminada)
  });

  test('reordenar intercambia columnas sin chocar y deja el orden pedido', async () => {
    const antes = await kanban.findColumnas(tablero);
    const ids = antes.map((c) => Number(c.id));
    const ordenesActuales = antes.map((c) => Number(c.orden));
    const nuevoOrden = [ids[1], ids[0], ...ids.slice(2)];
    const despues = await kanban.reordenarColumnas(tablero, nuevoOrden, abogadoId);
    expect(despues.map((c) => Number(c.id))).toEqual(nuevoOrden);
    // No se renumera a 0..n-1 (chocaría con el número de una columna ya eliminada,
    // que sigue "ocupado" para el índice único): se permutan los mismos números.
    expect(despues.map((c) => Number(c.orden))).toEqual(ordenesActuales);
  });

  test('reordenar con ids que no son del tablero o incompletos devuelve null y no cambia nada', async () => {
    const antes = (await kanban.findColumnas(tablero)).map((c) => Number(c.id));
    expect(await kanban.reordenarColumnas(tablero, [antes[0]], abogadoId)).toBeNull();
    expect(await kanban.reordenarColumnas(tablero, [...antes, 999999], abogadoId)).toBeNull();
    expect(await kanban.reordenarColumnas(tablero, [antes[0], antes[0], ...antes.slice(2)], abogadoId)).toBeNull();
    expect((await kanban.findColumnas(tablero)).map((c) => Number(c.id))).toEqual(antes);
  });

  test('contarPosicionesActivas cuenta solo las tarjetas vivas', async () => {
    const cols = await kanban.findColumnas(tablero);
    const t1 = Number((await tareas.create({ titulo: 'Tarjeta 1', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId }, abogadoId)).id);
    const t2 = Number((await tareas.create({ titulo: 'Tarjeta 2', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId }, abogadoId)).id);
    for (const t of [t1, t2]) {
      await kanban.upsertPosicion({ id_tablero: tablero, id_columna: cols[0].id, tipo_entidad: 'tarea', id_tarea: t }, abogadoId);
    }
    expect(await kanban.contarPosicionesActivas(cols[0].id)).toBe(2);

    // Regresión: eliminar la tarea dejaba su tarjeta fantasma en el tablero.
    await tareas.softDelete(t1, abogadoId);
    expect(await kanban.contarPosicionesActivas(cols[0].id)).toBe(1);
    const tarjetas = await kanban.findPosicionesByColumna(cols[0].id);
    expect(tarjetas.map((p) => Number(p.id_tarea))).toEqual([t2]);
  });
});
