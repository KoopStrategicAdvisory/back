'use strict';
/**
 * Pruebas de integración — Capa de Repositorios
 *
 * Valida que el SQL de cada repositorio funciona correctamente contra el
 * esquema real de PGlite en memoria: constraints, JOINs, filtros y lógica
 * de negocio que las pruebas unitarias (con mocks) no pueden verificar.
 */

process.env.ACCESS_TOKEN_SECRET  = 'test-int-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const bcrypt  = require('bcrypt');
const { getDb } = require('../../src/db/client');
const users      = require('../../src/repositories/users');
const clientes   = require('../../src/repositories/clientes');
const expedientes = require('../../src/repositories/expedientes');
const tareas     = require('../../src/repositories/tareas');
const auditoria  = require('../../src/repositories/auditoria');
const audiencias = require('../../src/repositories/audiencias');
const actuaciones = require('../../src/repositories/actuaciones');
const documentos  = require('../../src/repositories/documentos');
const calendario = require('../../src/repositories/calendario');
const financiero = require('../../src/repositories/financiero');
const { seedRoles, seedUser, assignRole, seedMateria, seedEstadoEtapa, seedTipoActuacion } = require('../functional/helpers');

let adminId, lawyerId, adminRoleId, lawyerRoleId;
let clienteId, expedienteId, comboId, estadoEtapaId;

beforeAll(async () => {
  const db   = await getDb();
  const roles = await seedRoles(db);
  adminRoleId  = roles.adminRoleId;
  lawyerRoleId = roles.lawyerRoleId;
  ({ comboId } = await seedMateria(db));
  ({ estadoEtapaId } = await seedEstadoEtapa(db));

  const admin  = await seedUser(db, { nombre: 'Admin Int', email: 'admin-int@test.com', password: 'Pass1!' });
  const lawyer = await seedUser(db, { nombre: 'Lawyer Int', email: 'lawyer-int@test.com', password: 'Pass1!' });
  await assignRole(db, admin.id, adminRoleId);
  await assignRole(db, lawyer.id, lawyerRoleId);
  adminId  = Number(admin.id);
  lawyerId = Number(lawyer.id);

  await db.query(`INSERT INTO estado_proceso (nombre) VALUES ('Activo') ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO prioridad (nombre, nivel) VALUES ('Alta', 1), ('Baja', 3) ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO estado_tarea (nombre) VALUES ('Pendiente'), ('Completada') ON CONFLICT DO NOTHING`);
}, 30000);

// ─── users ─────────────────────────────────────────────────────────────────

describe('Repositorio users', () => {
  test('findAll devuelve solo usuarios activos por defecto', async () => {
    const rows = await users.findAll();
    expect(rows.every((u) => u.active === true)).toBe(true);
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  test('findByEmail retorna el usuario con sus roles', async () => {
    const u = await users.findByEmail('admin-int@test.com');
    expect(u).not.toBeNull();
    expect(Array.isArray(u.roles)).toBe(true);
    expect(u.roles.some((r) => r.nombre === 'admin')).toBe(true);
  });

  test('findByEmail es case-insensitive', async () => {
    const u = await users.findByEmail('ADMIN-INT@TEST.COM');
    expect(u).not.toBeNull();
  });

  test('findById retorna null para ID inexistente', async () => {
    const u = await users.findById(99999);
    expect(u).toBeNull();
  });

  test('create respeta constraint UNIQUE en email', async () => {
    const hash = await bcrypt.hash('x', 1);
    await expect(
      users.create({ nombre: 'Dup', email: 'admin-int@test.com', password_hash: hash }, null)
    ).rejects.toThrow();
  });

  test('addRole asigna rol y getRoles lo devuelve', async () => {
    const db    = await getDb();
    const { rows: [r] } = await db.query(`SELECT id FROM roles WHERE nombre = 'abogado'`);
    await users.addRole(adminId, Number(r.id), adminId);
    const roles = await users.getRoles(adminId);
    expect(roles.some((x) => x.nombre === 'abogado')).toBe(true);
  });

  test('removeRole elimina el rol', async () => {
    const db    = await getDb();
    const { rows: [r] } = await db.query(`SELECT id FROM roles WHERE nombre = 'abogado'`);
    await users.removeRole(adminId, Number(r.id), adminId);
    const roles = await users.getRoles(adminId);
    expect(roles.some((x) => x.nombre === 'abogado')).toBe(false);
  });

  // La cuenta que firma los registros automáticos de Rama Judicial NO es una
  // persona: si saliera en Prospectos, un administrador podría descartarla.
  test('las cuentas de servicio (@koop.internal) no salen en usuarios ni en prospectos y no se pueden descartar', async () => {
    const db = await getDb();
    await db.query(`INSERT INTO users (nombre, email, password_hash, active) VALUES
      ('Sistema Koop (prueba)', 'sistema.prueba@koop.internal', 'x', false),
      ('Persona Pendiente', 'pendiente.real@correo.test', 'x', false)`);

    const prospectos = await users.findPendientesSinCliente();
    expect(prospectos.map((u) => u.email)).toContain('pendiente.real@correo.test');
    expect(prospectos.map((u) => u.email)).not.toContain('sistema.prueba@koop.internal');

    const inactivos = await users.findAll({ active: false });
    expect(inactivos.map((u) => u.email)).not.toContain('sistema.prueba@koop.internal');

    const { rows: [servicio] } = await db.query(`SELECT id FROM users WHERE email = 'sistema.prueba@koop.internal'`);
    expect(await users.hardDeletePendiente(Number(servicio.id))).toBeNull();
    const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1`, [servicio.id]);
    expect(rows).toHaveLength(1);

    // Limpieza: que no afecte al resto de pruebas.
    await db.query(`DELETE FROM users WHERE email IN ('sistema.prueba@koop.internal','pendiente.real@correo.test')`);
  });

  test('update modifica campos permitidos', async () => {
    const updated = await users.update(lawyerId, { cargo: 'Asociado Senior' }, adminId);
    expect(updated.cargo).toBe('Asociado Senior');
  });

  test('softDelete desactiva al usuario', async () => {
    const db   = await getDb();
    const hash = await bcrypt.hash('t', 1);
    const { rows: [tmp] } = await db.query(
      `INSERT INTO users (nombre, email, password_hash) VALUES ('Tmp','tmp-del@t.com',$1) RETURNING id`, [hash]
    );
    await users.softDelete(Number(tmp.id), adminId);
    const u = await users.findById(Number(tmp.id));
    expect(u.active).toBe(false);
  });

  test('findEquipo trae solo personas activas con rol de equipo (no clientes ni cuentas de servicio)', async () => {
    const db = await getDb();
    const hash = await bcrypt.hash('t', 1);
    const { rows: [cli] } = await db.query(`INSERT INTO users (nombre, email, password_hash) VALUES ('Solo Cliente','solo-cliente-eq@t.com',$1) RETURNING id`, [hash]);
    await db.query(`INSERT INTO roles (nombre) VALUES ('cliente') ON CONFLICT (nombre) DO NOTHING`);
    await db.query(`INSERT INTO user_rol (id_usuario, id_rol) SELECT $1, id FROM roles WHERE nombre = 'cliente'`, [cli.id]);

    const equipo = await users.findEquipo(['admin', 'abogado', 'socio']);
    const correos = equipo.map((u) => u.email);
    expect(correos).toEqual(expect.arrayContaining(['admin-int@test.com', 'lawyer-int@test.com']));
    expect(correos).not.toContain('solo-cliente-eq@t.com');
    expect(correos).not.toContain('tmp-del@t.com'); // desactivado
    expect(equipo.find((u) => u.email === 'lawyer-int@test.com').roles.map((r) => r.nombre)).toContain('abogado');
    expect(Object.keys(equipo[0]).sort()).toEqual(['email', 'foto_url', 'id', 'nombre', 'roles']); // nada mas que lo necesario (foto_url: para mostrar el avatar)
  });

  test('findAll con active=null trae activos e inactivos; con false solo los inactivos', async () => {
    const todos = await users.findAll({ active: null, limit: 1000 });
    const inactivos = await users.findAll({ active: false, limit: 1000 });
    expect(todos.some((u) => u.active === true)).toBe(true);
    expect(todos.some((u) => u.email === 'tmp-del@t.com')).toBe(true);
    expect(inactivos.length).toBeGreaterThanOrEqual(1);
    expect(inactivos.every((u) => u.active === false)).toBe(true);
    expect(todos.length).toBeGreaterThan(inactivos.length);
  });
});

// ─── clientes ──────────────────────────────────────────────────────────────

describe('Repositorio clientes', () => {
  test('create inserta un cliente y retorna la fila', async () => {
    const row = await clientes.create({ nombre: 'Corp Integración', tipo_persona: 'JURIDICA' }, adminId);
    expect(row).toHaveProperty('id');
    expect(row.nombre).toBe('Corp Integración');
    clienteId = Number(row.id);
  });

  test('findAll pagina correctamente', async () => {
    const rows = await clientes.findAll({ limit: 1, offset: 0 });
    expect(rows.length).toBe(1);
  });

  test('findAll filtra por búsqueda de texto', async () => {
    const rows = await clientes.findAll({ search: 'Corp Integración' });
    expect(rows.some((c) => Number(c.id) === clienteId)).toBe(true);
  });

  test('count devuelve el total de clientes activos', async () => {
    const total = await clientes.count();
    expect(total).toBeGreaterThanOrEqual(1);
  });
});

// ─── expedientes ────────────────────────────────────────────────────────────

describe('Repositorio expedientes', () => {
  test('create inserta expediente con FK a usuario', async () => {
    const row = await expedientes.create({
      numero_de_expediente: 'INT-EXP-001',
      id_cliente: clienteId,
      id_tipo_proc_subtipo_proc_tipo_pre: comboId,
      contraparte: 'Contraparte Int',
      correo_juzgado: 'juzgado@int.test',
    }, lawyerId);
    expect(row).toHaveProperty('id');
    expect(row.numero_de_expediente).toBe('INT-EXP-001');
    expedienteId = Number(row.id);
  });

  test('create rechaza número de expediente duplicado', async () => {
    await expect(
      expedientes.create({ numero_de_expediente: 'INT-EXP-001', id_tipo_proc_subtipo_proc_tipo_pre: comboId }, lawyerId)
    ).rejects.toThrow();
  });

  test('findById devuelve JOIN con nombre_cliente', async () => {
    const row = await expedientes.findById(expedienteId);
    expect(row).not.toBeNull();
    expect(row.nombre_cliente).toBe('Corp Integración');
  });

  test('findAll filtra por id_usuario y respeta active=true', async () => {
    const rows = await expedientes.findAll({ id_usuario: lawyerId });
    expect(rows.every((e) => e.id_usuario == lawyerId)).toBe(true);
  });

  test('findAll filtro search busca por numero_de_expediente', async () => {
    const rows = await expedientes.findAll({ search: 'INT-EXP' });
    expect(rows.some((e) => Number(e.id) === expedienteId)).toBe(true);
  });

  test('update modifica campo permitido', async () => {
    const updated = await expedientes.update(expedienteId, {
      juzgado_o_autoridad_que_conoce: 'Juzgado 7 Civil',
    }, lawyerId);
    expect(updated.juzgado_o_autoridad_que_conoce).toBe('Juzgado 7 Civil');
  });

  test('createEtapa inserta etapa y retorna fila', async () => {
    const etapa = await expedientes.createEtapa(expedienteId, { origen: 'manual', orden: 1, id_estado_etapa: estadoEtapaId }, lawyerId);
    expect(etapa).toHaveProperty('id');
    expect(Number(etapa.id_expediente)).toBe(expedienteId);
  });

  test('findEtapas devuelve etapas del expediente', async () => {
    const rows = await expedientes.findEtapas(expedienteId);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  test('softDelete desactiva el expediente', async () => {
    const result = await expedientes.softDelete(expedienteId, lawyerId);
    expect(result).toHaveProperty('id');
    const row = await expedientes.findById(expedienteId);
    expect(row.active).toBe(false);
  });

  test('findAll no devuelve expedientes eliminados (active=true)', async () => {
    const rows = await expedientes.findAll();
    expect(rows.every((e) => e.active === true)).toBe(true);
  });

  test('findIdsByUsuario devuelve solo los ids de expedientes activos de ese abogado', async () => {
    const row = await expedientes.create({
      numero_de_expediente: 'INT-EXP-IDS',
      id_tipo_proc_subtipo_proc_tipo_pre: comboId,
    }, lawyerId);
    const ids = await expedientes.findIdsByUsuario(lawyerId);
    expect(ids).toContain(Number(row.id));
    expect(ids).not.toContain(expedienteId); // ya fue soft-deleted arriba
  });
});

// ─── tareas ────────────────────────────────────────────────────────────────

describe('Repositorio tareas', () => {
  let tareaId, checklistItemId;
  let estadoPendienteId, estadoCompletadaId, prioridadAltaId;

  beforeAll(async () => {
    const db = await getDb();
    // Necesitamos un expediente activo para las tareas con FK
    const { rows: [exp] } = await db.query(
      `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-TAREA-EXP',$2) RETURNING id`,
      [lawyerId, comboId]
    );
    expedienteId = Number(exp.id);

    const { rows: [ep] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Pendiente'`);
    const { rows: [ec] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Completada'`);
    const { rows: [pa] } = await db.query(`SELECT id FROM prioridad WHERE nombre = 'Alta'`);
    estadoPendienteId  = Number(ep.id);
    estadoCompletadaId = Number(ec.id);
    prioridadAltaId    = Number(pa.id);
  });

  test('create inserta tarea y retorna fila con JOIN', async () => {
    const row = await tareas.create({
      titulo:              'Tarea integración',
      id_expediente:       expedienteId,
      id_prioridad:        prioridadAltaId,
      id_estado_tarea:     estadoPendienteId,
      id_usuario_asignado: lawyerId,
      fecha_limite:        '2026-12-31',
    }, lawyerId);
    expect(row).toHaveProperty('id');
    expect(row.titulo).toBe('Tarea integración');
    tareaId = Number(row.id);
    // JOIN columns only available via findById, not INSERT RETURNING *
    const full = await tareas.findById(tareaId);
    expect(full.nombre_prioridad).toBe('Alta');
  });

  test('findAll filtra por id_expediente', async () => {
    const rows = await tareas.findAll({ id_expediente: expedienteId });
    expect(rows.some((t) => Number(t.id) === tareaId)).toBe(true);
  });

  test('findMisTareas devuelve solo las del usuario asignado', async () => {
    const rows = await tareas.findMisTareas(String(lawyerId));
    expect(rows.some((t) => Number(t.id) === tareaId)).toBe(true);
  });

  test('update cambia estado a Completada y deriva fecha_completado', async () => {
    const updated = await tareas.update(tareaId, { id_estado_tarea: estadoCompletadaId }, lawyerId);
    expect(Number(updated.id_estado_tarea)).toBe(estadoCompletadaId);
    expect(updated.fecha_completado).not.toBeNull();
  });

  test('update revierte a Pendiente y limpia fecha_completado', async () => {
    const updated = await tareas.update(tareaId, { id_estado_tarea: estadoPendienteId }, lawyerId);
    expect(Number(updated.id_estado_tarea)).toBe(estadoPendienteId);
    expect(updated.fecha_completado).toBeNull();
  });

  test('create con id_estado_tarea Completada ya trae fecha_completado', async () => {
    const row = await tareas.create({
      titulo: 'Tarea creada ya completada',
      id_expediente: expedienteId,
      id_estado_tarea: estadoCompletadaId,
    }, lawyerId);
    expect(row.fecha_completado).not.toBeNull();
  });

  describe('auditoria: registro de tareas completadas', () => {
    test('completar una tarea deja un registro con quien y cuando', async () => {
      const t = await tareas.create({ titulo: 'Tarea a completar', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId }, lawyerId);
      await tareas.update(t.id, { id_estado_tarea: estadoCompletadaId }, adminId);
      const rows = await auditoria.findAll({ tabla: 'tareas', id_registro: t.id });
      expect(rows).toHaveLength(1);
      expect(rows[0].operacion).toBe('UPDATE');
      expect(String(rows[0].id_usuario)).toBe(String(adminId));
      expect(rows[0].nombre_usuario).toBe('Admin Int');
      expect(rows[0].datos_despues).toMatchObject({ evento: 'completada', titulo: 'Tarea a completar', id_expediente: expedienteId });
      expect(rows[0].created_at).not.toBeNull();
    });

    test('crear una tarea ya completada tambien queda registrada', async () => {
      const t = await tareas.create({ titulo: 'Nace completada', id_expediente: expedienteId, id_estado_tarea: estadoCompletadaId }, lawyerId);
      const rows = await auditoria.findAll({ tabla: 'tareas', id_registro: t.id });
      expect(rows).toHaveLength(1);
      expect(rows[0].operacion).toBe('INSERT');
    });

    test('re-guardar una tarea ya completada (sin cambiar de estado real) no duplica el registro', async () => {
      const t = await tareas.create({ titulo: 'Ya completada, se re-guarda', id_expediente: expedienteId, id_estado_tarea: estadoCompletadaId }, lawyerId);
      await tareas.update(t.id, { id_estado_tarea: estadoCompletadaId }, lawyerId);
      await tareas.update(t.id, { titulo: 'Ya completada, se re-guarda (editada)' }, lawyerId);
      const rows = await auditoria.findAll({ tabla: 'tareas', id_registro: t.id });
      expect(rows).toHaveLength(1);
    });

    test('completar, revertir y volver a completar deja dos registros (uno por cada transicion real)', async () => {
      const t = await tareas.create({ titulo: 'Va y vuelve', id_expediente: expedienteId, id_estado_tarea: estadoPendienteId }, lawyerId);
      await tareas.update(t.id, { id_estado_tarea: estadoCompletadaId }, lawyerId);
      await tareas.update(t.id, { id_estado_tarea: estadoPendienteId }, lawyerId);
      await tareas.update(t.id, { id_estado_tarea: estadoCompletadaId }, lawyerId);
      const rows = await auditoria.findAll({ tabla: 'tareas', id_registro: t.id });
      expect(rows).toHaveLength(2);
    });

    test('findAll filtra por expediente (join contra tareas) y count coincide', async () => {
      const { rows: [otroExp] } = await (await getDb()).query(
        `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-TAREA-EXP-2',$2) RETURNING id`,
        [lawyerId, comboId]
      );
      const idOtroExp = Number(otroExp.id);
      const propia = await tareas.create({ titulo: 'De este expediente', id_expediente: expedienteId, id_estado_tarea: estadoCompletadaId }, lawyerId);
      const ajena  = await tareas.create({ titulo: 'De otro expediente', id_expediente: idOtroExp, id_estado_tarea: estadoCompletadaId }, lawyerId);

      const propias = await auditoria.findAll({ id_expediente: expedienteId });
      expect(propias.some((r) => Number(r.id_registro) === Number(propia.id))).toBe(true);
      expect(propias.some((r) => Number(r.id_registro) === Number(ajena.id))).toBe(false);

      const total = await auditoria.count({ id_expediente: expedienteId });
      expect(total).toBe(propias.length);
    });
  });

  test('createChecklistItem inserta item en tarea', async () => {
    const item = await tareas.createChecklistItem({ id_tarea: tareaId, titulo: 'Subitem 1' }, lawyerId);
    expect(item).toHaveProperty('id');
    expect(item.titulo).toBe('Subitem 1');
    expect(item.completado).toBe(false);
    checklistItemId = Number(item.id);
  });

  test('updateChecklistItem marca como completado', async () => {
    const updated = await tareas.updateChecklistItem(checklistItemId, { completado: true }, lawyerId);
    expect(updated.completado).toBe(true);
  });

  test('softDeleteChecklistItem desactiva el item', async () => {
    const result = await tareas.softDeleteChecklistItem(checklistItemId, lawyerId);
    expect(result).toHaveProperty('id');
  });

  test('findChecklist no devuelve items inactivos', async () => {
    const items = await tareas.findChecklist(tareaId);
    expect(items.every((i) => i.active !== false)).toBe(true);
  });
});

// ─── actuaciones y documentos (filtro id_expediente_in) ─────────────────────

describe('Repositorio actuaciones y documentos — filtro id_expediente_in', () => {
  let expA, expB, tipoActuacionId, tipoDocumentoId;

  beforeAll(async () => {
    const db = await getDb();
    ({ tipoActuacionId } = await seedTipoActuacion(db));

    await db.query(`INSERT INTO tipo_documento (nombre) VALUES ('Memorial') ON CONFLICT (nombre) DO NOTHING`);
    const { rows: [td] } = await db.query(`SELECT id FROM tipo_documento WHERE nombre = 'Memorial'`);
    tipoDocumentoId = Number(td.id);

    const { rows: [a] } = await db.query(
      `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-SCOPE-A',$2) RETURNING id`,
      [lawyerId, comboId]
    );
    const { rows: [b] } = await db.query(
      `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-SCOPE-B',$2) RETURNING id`,
      [adminId, comboId]
    );
    expA = Number(a.id);
    expB = Number(b.id);

    await actuaciones.create({ id_expediente: expA, fecha: '2026-05-01', id_tipo_actuacion: tipoActuacionId, titulo: 'Actuación A' }, lawyerId);
    await actuaciones.create({ id_expediente: expB, fecha: '2026-05-02', id_tipo_actuacion: tipoActuacionId, titulo: 'Actuación B' }, adminId);

    await documentos.create({ id_expediente: expA, id_tipo_documento: tipoDocumentoId, nombre_archivo: 'doc-a.pdf', url_storage: 'documentos/doc-a.pdf' }, lawyerId);
    await documentos.create({ id_expediente: expB, id_tipo_documento: tipoDocumentoId, nombre_archivo: 'doc-b.pdf', url_storage: 'documentos/doc-b.pdf' }, adminId);
  });

  test('actuaciones.findAll con id_expediente_in solo devuelve las de los expedientes indicados', async () => {
    const rows = await actuaciones.findAll({ id_expediente_in: [expA] });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => Number(r.id_expediente) === expA)).toBe(true);
    expect(rows.some((r) => Number(r.id_expediente) === expB)).toBe(false);
  });

  test('documentos.findAll con id_expediente_in solo devuelve los de los expedientes indicados', async () => {
    const rows = await documentos.findAll({ id_expediente_in: [expA] });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => Number(r.id_expediente) === expA)).toBe(true);
    expect(rows.some((r) => Number(r.id_expediente) === expB)).toBe(false);
  });
});

// ─── calendario ────────────────────────────────────────────────────────────

describe('Repositorio calendario', () => {
  const FECHA = '2027-03-15';
  let clienteIntId, expedienteIntId, estadoPendienteId;
  let tareaAgendaId, audienciaAgendaId, eventoAgendaId;

  beforeAll(async () => {
    const db = await getDb();
    const cliente = await clientes.create({ nombre: 'Cliente Calendario Int' }, lawyerId);
    clienteIntId = Number(cliente.id);
    const { rows: [exp] } = await db.query(
      `INSERT INTO expediente (id_usuario, numero_de_expediente, id_cliente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'INT-CAL-EXP',$2,$3) RETURNING id`,
      [lawyerId, clienteIntId, comboId]
    );
    expedienteIntId = Number(exp.id);
    const { rows: [ep] } = await db.query(`SELECT id FROM estado_tarea WHERE nombre = 'Pendiente'`);
    estadoPendienteId = Number(ep.id);

    const tarea = await tareas.create({
      titulo: 'Tarea agenda int', id_expediente: expedienteIntId,
      id_estado_tarea: estadoPendienteId, fecha_limite: FECHA,
    }, lawyerId);
    tareaAgendaId = Number(tarea.id);

    const audiencia = await audiencias.create({
      id_expediente: expedienteIntId, tipo_audiencia: 'Conciliación',
      fecha_programada: `${FECHA}T09:00:00Z`, id_usuario_responsable: lawyerId,
    }, lawyerId);
    audienciaAgendaId = Number(audiencia.id);

    const evento = await calendario.createEvento({
      tipo: 'reunion', titulo: 'Reunión agenda int', fecha: FECHA,
      id_expediente: expedienteIntId, id_usuario_responsable: lawyerId,
    }, lawyerId);
    eventoAgendaId = Number(evento.id);
  });

  test('findAgenda combina tarea, audiencia y evento del mismo expediente y fecha', async () => {
    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_expediente: expedienteIntId });
    expect(agenda.map((a) => a.tipo).sort()).toEqual(['audiencia', 'reunion', 'tarea']);
    expect(agenda.find((a) => a.tipo === 'tarea').id).toBe(tareaAgendaId);
    expect(agenda.find((a) => a.tipo === 'audiencia').id).toBe(audienciaAgendaId);
    expect(agenda.find((a) => a.tipo === 'reunion').id).toBe(eventoAgendaId);
  });

  test('createEvento/updateEvento hacen sobrevivir hora y duracion_minutos', async () => {
    const evento = await calendario.createEvento({
      tipo: 'reunion', titulo: 'Reunión con hora y duración', fecha: FECHA, hora: '10:00', duracion_minutos: 45,
    }, lawyerId);
    expect(evento.hora).toMatch(/^10:00/);
    expect(Number(evento.duracion_minutos)).toBe(45);

    const actualizado = await calendario.updateEvento(evento.id, { hora: '15:30', duracion_minutos: 90 }, lawyerId);
    expect(actualizado.hora).toMatch(/^15:30/);
    expect(Number(actualizado.duracion_minutos)).toBe(90);

    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA });
    const enAgenda = agenda.find((a) => a.id === evento.id && a.tipo === 'reunion');
    expect(enAgenda.hora).toMatch(/^15:30/);
    expect(Number(enAgenda.duracion_minutos)).toBe(90);
  });

  test('findAgenda ordena cronologicamente mezclando tareas (sin hora), audiencias y eventos', async () => {
    const fechaOrden = '2027-04-20';
    const tareaSinHora = await tareas.create({
      titulo: 'Tarea orden', id_expediente: expedienteIntId, id_estado_tarea: estadoPendienteId, fecha_limite: fechaOrden,
    }, lawyerId);
    const eventoTarde = await calendario.createEvento({
      tipo: 'reunion', titulo: 'Reunión tarde', fecha: fechaOrden, hora: '16:00',
    }, lawyerId);
    const eventoTemprano = await calendario.createEvento({
      tipo: 'anuncio', titulo: 'Anuncio temprano', fecha: fechaOrden, hora: '08:00', visible_todos_clientes: true,
    }, lawyerId);

    const agenda = await calendario.findAgenda({ fecha_desde: fechaOrden, fecha_hasta: fechaOrden });
    const orden = agenda.map((a) => a.id + ':' + a.tipo);
    const idxTareaSinHora = orden.indexOf(tareaSinHora.id + ':tarea');
    const idxEventoTemprano = orden.indexOf(eventoTemprano.id + ':anuncio');
    const idxEventoTarde = orden.indexOf(eventoTarde.id + ':reunion');
    // Sin hora (tarea) va al inicio del día; luego 08:00 antes que 16:00.
    expect(idxTareaSinHora).toBeLessThan(idxEventoTemprano);
    expect(idxEventoTemprano).toBeLessThan(idxEventoTarde);
  });

  test('findAgenda para un cliente solo trae lo de su propio expediente', async () => {
    const agenda = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: clienteIntId });
    // La audiencia y la reunión de su expediente; la tarea es trabajo interno y no se le muestra.
    expect(agenda).toHaveLength(2);
    expect(agenda.map((a) => a.tipo).sort()).toEqual(['audiencia', 'reunion']);
  });

  test('un anuncio dirigido a clientes especificos no aparece para otro cliente', async () => {
    const otroCliente = await clientes.create({ nombre: 'Otro Cliente Calendario Int' }, lawyerId);
    const anuncio = await calendario.createEvento({
      tipo: 'anuncio', titulo: 'Anuncio dirigido', fecha: FECHA,
      visible_todos_clientes: false, clienteIds: [clienteIntId],
    }, lawyerId);

    const agendaMia = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: clienteIntId });
    expect(agendaMia.some((a) => a.id === anuncio.id && a.tipo === 'anuncio')).toBe(true);

    const agendaOtro = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: Number(otroCliente.id) });
    expect(agendaOtro.some((a) => a.id === anuncio.id && a.tipo === 'anuncio')).toBe(false);
  });

  test('updateEvento reemplaza la lista de clientes objetivo', async () => {
    const otroCliente = await clientes.create({ nombre: 'Otro Cliente Editable Int' }, lawyerId);
    const evento = await calendario.createEvento({
      tipo: 'anuncio', titulo: 'Anuncio editable', fecha: FECHA,
      visible_todos_clientes: false, clienteIds: [clienteIntId],
    }, lawyerId);
    await calendario.updateEvento(evento.id, { clienteIds: [Number(otroCliente.id)] }, lawyerId);

    // El id de un evento no es unico entre tipos (tarea/audiencia/evento son tablas
    // distintas, cada una con su propia secuencia) — hay que filtrar tambien por tipo
    // para no confundir este evento con una tarea/audiencia que tenga el mismo id.
    const esEsteEvento = (a) => a.id === evento.id && a.tipo === 'anuncio';
    const agendaOriginal = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: clienteIntId });
    expect(agendaOriginal.some(esEsteEvento)).toBe(false);
    const agendaNueva = await calendario.findAgenda({ fecha_desde: FECHA, fecha_hasta: FECHA, id_cliente: Number(otroCliente.id) });
    expect(agendaNueva.some(esEsteEvento)).toBe(true);
  });

  test('softDeleteEvento lo saca de la agenda', async () => {
    const evento = await calendario.createEvento({ tipo: 'reunion', titulo: 'Reunión a borrar', fecha: FECHA }, lawyerId);
    const antes = await calendario.findEventos({ fecha_desde: FECHA, fecha_hasta: FECHA });
    expect(antes.some((e) => e.id === evento.id)).toBe(true);

    await calendario.softDeleteEvento(evento.id, lawyerId);
    const despues = await calendario.findEventos({ fecha_desde: FECHA, fecha_hasta: FECHA });
    expect(despues.some((e) => e.id === evento.id)).toBe(false);
  });
});

// ─── financiero ────────────────────────────────────────────────────────────

describe('Repositorio financiero', () => {
  let honorarioId;

  test('createHonorario inserta con FK a expediente', async () => {
    const row = await financiero.createHonorario({
      id_expediente:       expedienteId,
      modalidad:           'fijo',
      monto_total_pactado: 8000000,
      moneda:              'COP',
    }, adminId);
    expect(row).toHaveProperty('id');
    honorarioId = Number(row.id);
  });

  test('createPago registra pago vinculado al honorario', async () => {
    const row = await financiero.createPago({
      id_expediente: expedienteId,
      id_honorario:  honorarioId,
      monto:         3000000,
      fecha_pago:    '2026-07-10',
    }, adminId);
    expect(row).toHaveProperty('id');
    expect(parseFloat(row.monto)).toBe(3000000);
  });

  test('getResumen agrega totales correctamente', async () => {
    const resumen = await financiero.getResumen(expedienteId);
    expect(parseFloat(resumen.total_honorarios)).toBe(8000000);
    expect(parseFloat(resumen.total_pagado)).toBe(3000000);
    expect(parseFloat(resumen.total_gastos)).toBe(0);
  });

  test('findHonorarios lista los honorarios del expediente', async () => {
    const rows = await financiero.findHonorarios({ id_expediente: expedienteId });
    expect(rows.some((h) => Number(h.id) === honorarioId)).toBe(true);
  });
});
