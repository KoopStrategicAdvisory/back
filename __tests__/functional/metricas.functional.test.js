'use strict';
/**
 * Pruebas funcionales — Administrar → Métricas (GET /api/metricas).
 * Se siembran cifras conocidas y se comprueba que el resumen y cada bloque las cuenten bien; y que solo
 * un administrador pueda verlas.
 */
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
const { makeApp, seedRoles, seedMateria, seedUser, assignRole, tokenFor, seedTareasCatalogos, seedEstadoProceso } = require('./helpers');

let app; let db; let adminToken; let lawyerToken; let clientToken;

const get = (token, q = '') => request(app).get(`/api/metricas${q}`).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  db = await getDb();
  const roles = await seedRoles(db);
  const { comboId } = await seedMateria(db);
  const cats = await seedTareasCatalogos(db);
  const { estadoActivoId } = await seedEstadoProceso(db);

  const admin = await seedUser(db, { nombre: 'Admin Métricas', email: 'admin-m@koop.test' });
  const ana = await seedUser(db, { nombre: 'Ana Abogada', email: 'ana-m@koop.test' });
  const cli = await seedUser(db, { nombre: 'Cliente Portal', email: 'cli-m@koop.test' });
  await assignRole(db, admin.id, roles.adminRoleId);
  await assignRole(db, ana.id, roles.lawyerRoleId);
  await assignRole(db, cli.id, roles.clientRoleId);
  adminToken = tokenFor({ id: admin.id, nombre: admin.nombre, email: admin.email, roles: ['admin'] });
  lawyerToken = tokenFor({ id: ana.id, nombre: ana.nombre, email: ana.email, roles: ['abogado'] });
  clientToken = tokenFor({ id: cli.id, nombre: cli.nombre, email: cli.email, roles: ['cliente'] });

  const { rows: [c1] } = await db.query(`INSERT INTO clientes (nombre) VALUES ('Cliente Uno') RETURNING id`);
  await db.query(`INSERT INTO clientes (nombre) VALUES ('Cliente Dos')`);
  await db.query(`UPDATE users SET id_cliente = $1 WHERE id = $2`, [c1.id, cli.id]);

  const exp = [];
  for (const n of ['KOOP-2026-1', 'KOOP-2026-2', 'KOOP-2026-3']) {
    const { rows: [e] } = await db.query(
      `INSERT INTO expediente (id_usuario, id_cliente, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre, id_estado_proceso)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`, [ana.id, c1.id, n, comboId, n === 'KOOP-2026-3' ? null : estadoActivoId]);
    exp.push(Number(e.id));
  }
  await db.query(`UPDATE expediente SET active = false WHERE id = $1`, [exp[2]]); // uno inactivo no cuenta

  const ayer = "(now() AT TIME ZONE 'America/Bogota')::date - 1";
  const manana = "(now() AT TIME ZONE 'America/Bogota')::date + 1";
  // 2 abiertas (una vencida), 1 completada recién
  await db.query(`INSERT INTO tareas (id_expediente, titulo, id_usuario_asignado, id_estado_tarea, id_prioridad, fecha_limite) VALUES ($1,'vencida',$2,$3,$4,${ayer})`, [exp[0], ana.id, cats.estadoPendienteId, cats.prioridadAltaId]);
  await db.query(`INSERT INTO tareas (id_expediente, titulo, id_usuario_asignado, id_estado_tarea, id_prioridad, fecha_limite) VALUES ($1,'al dia',$2,$3,$4,${manana})`, [exp[0], ana.id, cats.estadoPendienteId, cats.prioridadAltaId]);
  await db.query(`INSERT INTO tareas (id_expediente, titulo, id_usuario_asignado, id_estado_tarea, fecha_completado, fecha_creacion) VALUES ($1,'hecha',$2,$3, now(), now() - interval '4 days')`, [exp[0], ana.id, cats.estadoCompletadoId]);

  await db.query(`INSERT INTO audiencias (id_expediente, tipo_audiencia, fecha_programada, estado) VALUES ($1,'Inicial', now() + interval '5 days', 'programada')`, [exp[0]]);
  await db.query(`INSERT INTO audiencias (id_expediente, tipo_audiencia, fecha_programada, estado) VALUES ($1,'Vieja', now() - interval '40 days', 'celebrada')`, [exp[0]]);

  const { rows: [h] } = await db.query(`INSERT INTO honorarios (id_expediente, modalidad, monto_total_pactado, estado) VALUES ($1,'fijo', 5000000, 'vigente') RETURNING id`, [exp[0]]);
  await db.query(`INSERT INTO pagos (id_expediente, id_honorario, fecha_pago, monto, estado) VALUES ($1,$2,current_date, 2000000, 'confirmado')`, [exp[0], h.id]);
  await db.query(`INSERT INTO pagos (id_expediente, id_honorario, fecha_pago, monto, estado) VALUES ($1,$2,current_date, 700000, 'pendiente')`, [exp[0], h.id]);
  await db.query(`INSERT INTO gastos_proceso (id_expediente, fecha_gasto, monto, reembolsable, reembolsado) VALUES ($1,current_date, 300000, true, false)`, [exp[0]]);

  app = makeApp();
}, 60000);

describe('Métricas de la firma', () => {
  test('sin sesión → 401; abogado → 403; cliente → 403', async () => {
    expect((await request(app).get('/api/metricas')).status).toBe(401);
    expect((await get(lawyerToken)).status).toBe(403);
    expect((await get(clientToken)).status).toBe(403);
  });

  test('el administrador recibe todos los bloques y nada quedó incompleto', async () => {
    const res = await get(adminToken);
    expect(res.status).toBe(200);
    expect(res.body.incompletos).toEqual([]);
    for (const k of ['resumen', 'expedientes', 'tareas', 'audiencias', 'documentos', 'consultas', 'financiero', 'actividad']) {
      expect(res.body).toHaveProperty(k);
    }
    expect(res.body.meses).toBe(12);
  });

  test('el resumen cuenta bien (lo inactivo no cuenta)', async () => {
    const { resumen } = (await get(adminToken)).body;
    expect(resumen).toMatchObject({
      expedientes_activos: 2, expedientes_nuevos_30d: 2, clientes_activos: 2, clientes_con_portal: 1,
      tareas_abiertas: 2, tareas_vencidas: 1, tareas_completadas_30d: 1, audiencias_proximas_30d: 1,
    });
    expect(resumen.equipo).toBe(2); // admin + abogada; el cliente del portal no es equipo
  });

  test('"en curso" no cuenta los expedientes terminados (sentencia, ganado…), aunque sigan activos en el sistema', async () => {
    const antes = (await get(adminToken)).body.resumen;
    expect(antes).toMatchObject({ expedientes_activos: 2, expedientes_en_curso: 2, expedientes_terminados: 0 });
    const { rows: [est] } = await db.query(`INSERT INTO estado_proceso (nombre) VALUES ('Terminado por sentencia') ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`);
    const { rows: [uno] } = await db.query(`SELECT id, id_estado_proceso FROM expediente WHERE active ORDER BY id LIMIT 1`);
    await db.query(`UPDATE expediente SET id_estado_proceso = $1 WHERE id = $2`, [est.id, uno.id]);
    try {
      const { resumen } = (await get(adminToken)).body;
      expect(resumen).toMatchObject({ expedientes_activos: 2, expedientes_en_curso: 1, expedientes_terminados: 1 });
    } finally {
      await db.query(`UPDATE expediente SET id_estado_proceso = $1 WHERE id = $2`, [uno.id_estado_proceso, uno.id]);
    }
  });

  test('expedientes: por estado, por responsable y nuevos por mes (sin meses vacíos)', async () => {
    const { expedientes } = (await get(adminToken, '?meses=6')).body;
    expect(expedientes.por_estado).toEqual([{ nombre: 'Activo', total: 2 }]);
    expect(expedientes.por_responsable).toEqual([{ nombre: 'Ana Abogada', total: 2 }]);
    expect(expedientes.nuevos_por_mes).toHaveLength(6);
    expect(expedientes.nuevos_por_mes.at(-1).total).toBe(2);
    expect(expedientes.nuevos_por_mes.slice(0, 5).every((m) => m.total === 0)).toBe(true);
  });

  test('tareas: por responsable con vencidas y completadas, y promedio de días para cerrar', async () => {
    const { tareas } = (await get(adminToken)).body;
    expect(tareas.por_responsable).toEqual([{ nombre: 'Ana Abogada', abiertas: 2, vencidas: 1, completadas_30d: 1 }]);
    expect(tareas.promedio_dias_cierre).toBeGreaterThanOrEqual(3.9);
    expect(tareas.promedio_dias_cierre).toBeLessThanOrEqual(4.1);
    expect(tareas.abiertas_por_prioridad).toEqual([{ nombre: 'Alta', total: 2 }]);
  });

  test('audiencias: próximas con su expediente, y por estado', async () => {
    const { audiencias } = (await get(adminToken)).body;
    expect(audiencias.proximas).toHaveLength(1);
    expect(audiencias.proximas[0]).toMatchObject({ tipo_audiencia: 'Inicial', numero_de_expediente: 'KOOP-2026-1', nombre_cliente: 'Cliente Uno' });
    expect(audiencias.por_estado.map((e) => e.nombre).sort()).toEqual(['celebrada', 'programada']);
  });

  test('finanzas: pactado, recibido (solo lo confirmado), por cobrar, por confirmar y gastos por reembolsar', async () => {
    const { financiero } = (await get(adminToken)).body;
    expect(financiero).toMatchObject({ moneda: 'COP', pactado: 5000000, recibido: 2000000, por_cobrar: 3000000, por_confirmar: 700000, gastos: 300000, por_reembolsar: 300000 });
    expect(financiero.recibido_por_mes.at(-1).total).toBe(2000000);
  });

  test('el rango de meses se limita (mínimo 3, máximo 36)', async () => {
    expect((await get(adminToken, '?meses=1')).body.meses).toBe(3);
    expect((await get(adminToken, '?meses=500')).body.meses).toBe(36);
    expect((await get(adminToken, '?meses=abc')).body.meses).toBe(12);
  });
});
