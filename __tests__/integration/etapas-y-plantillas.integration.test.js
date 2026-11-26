'use strict';
/**
 * Bloque 2 contra Postgres real: editar una etapa (orden, etapa, fecha de fin al
 * completarla) y crear tareas de plantilla (antes siempre fallaba).
 */

process.env.NODE_ENV = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const { getDb } = require('../../src/db/client');
const expedientes = require('../../src/repositories/expedientes');
const iterProcesal = require('../../src/repositories/iter_procesal');
const { seedRoles, seedUser, assignRole, seedMateria } = require('../functional/helpers');

let usuarioId, comboId, expedienteId, etapaA, etapaB, estadoPendiente, estadoCompletada;

beforeAll(async () => {
  const db = await getDb();
  const roles = await seedRoles(db);
  ({ comboId } = await seedMateria(db));
  const u = await seedUser(db, { nombre: 'Etapas Int', email: 'etapas-int@test.com' });
  await assignRole(db, u.id, roles.lawyerRoleId);
  usuarioId = Number(u.id);

  await db.query(`INSERT INTO estado_etapa (nombre) VALUES ('Pendiente'), ('Completada') ON CONFLICT (nombre) DO NOTHING`);
  estadoPendiente = Number((await db.query(`SELECT id FROM estado_etapa WHERE nombre = 'Pendiente'`)).rows[0].id);
  estadoCompletada = Number((await db.query(`SELECT id FROM estado_etapa WHERE nombre = 'Completada'`)).rows[0].id);
  await db.query(`INSERT INTO etapas_procesales (id_tipo_proceso, nombre_etapa) VALUES (1, 'Demanda'), (1, 'Contestación')`);
  const etapas = (await db.query(`SELECT id FROM etapas_procesales ORDER BY id`)).rows;
  etapaA = Number(etapas[0].id);
  etapaB = Number(etapas[1].id);

  const { rows: [e] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre) VALUES ($1,'ETAPAS-INT',$2) RETURNING id`,
    [usuarioId, comboId]
  );
  expedienteId = Number(e.id);
}, 30000);

describe('expedientes.updateEtapa', () => {
  let etapaId;

  beforeEach(async () => {
    const e = await expedientes.createEtapa(expedienteId, { id_etapa: etapaA, orden: 1, id_estado_etapa: estadoPendiente }, usuarioId);
    etapaId = Number(e.id);
  });

  test('cambiar el orden y la etapa SÍ se guarda (antes se descartaba en silencio)', async () => {
    const r = await expedientes.updateEtapa(etapaId, { orden: 5, id_etapa: etapaB }, usuarioId);
    expect(Number(r.orden)).toBe(5);
    expect(Number(r.id_etapa)).toBe(etapaB);
  });

  test('al pasarla a Completada queda la fecha de fin (hoy) si nadie indicó otra', async () => {
    const r = await expedientes.updateEtapa(etapaId, { id_estado_etapa: estadoCompletada }, usuarioId);
    expect(r.fecha_fin_real).not.toBeNull();
    const hoy = new Date();
    const fin = new Date(r.fecha_fin_real);
    expect(Math.abs(fin.getTime() - hoy.getTime())).toBeLessThan(2 * 86400000);
  });

  test('si se indica una fecha de fin, se respeta esa', async () => {
    const r = await expedientes.updateEtapa(etapaId, { id_estado_etapa: estadoCompletada, fecha_fin_real: '2026-03-10' }, usuarioId);
    expect(new Date(r.fecha_fin_real).toISOString().slice(0, 10)).toBe('2026-03-10');
  });

  test('un cambio que no es de estado no inventa fecha de fin', async () => {
    const r = await expedientes.updateEtapa(etapaId, { observaciones: 'nota' }, usuarioId);
    expect(r.fecha_fin_real).toBeNull();
  });
});

describe('iterProcesal.createTareaPlantilla', () => {
  let idIter;

  beforeAll(async () => {
    const paso = await iterProcesal.create({ id_tipo_proc_subtipo_proc_tipo_pre: comboId, id_etapa: etapaA, orden: 1 }, usuarioId);
    idIter = Number(paso.id);
  });

  test('crea la tarea colgada de su paso, con valores por defecto válidos', async () => {
    const t = await iterProcesal.createTareaPlantilla({ id_iter_plantilla: idIter, titulo: 'Presentar demanda' }, usuarioId);
    expect(Number(t.id_iter_plantilla)).toBe(idIter);
    expect(t.dias_habiles).toBe('H');
    expect(Number(t.dias_desde_etapa)).toBe(0);
  });

  test('acepta calendario (C) y meses (M) y los guarda tal cual', async () => {
    const c = await iterProcesal.createTareaPlantilla({ id_iter_plantilla: idIter, titulo: 'En calendario', dias_habiles: 'C', dias_desde_etapa: 30 }, usuarioId);
    const m = await iterProcesal.createTareaPlantilla({ id_iter_plantilla: idIter, titulo: 'En meses', dias_habiles: 'M', dias_desde_etapa: 3 }, usuarioId);
    expect(c.dias_habiles).toBe('C');
    expect(Number(m.dias_desde_etapa)).toBe(3);
    const lista = await iterProcesal.findTareasByIter(idIter);
    expect(lista.map((t) => t.titulo)).toEqual(expect.arrayContaining(['Presentar demanda', 'En calendario', 'En meses']));
  });

  test('sin indicar a qué paso pertenece, la base la rechaza (así se veía el error antes)', async () => {
    await expect(iterProcesal.createTareaPlantilla({ titulo: 'Huérfana' }, usuarioId)).rejects.toThrow();
  });
});
