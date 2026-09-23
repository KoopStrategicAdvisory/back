'use strict';
// Verifica el mecanismo central de "etapas por calidad": la línea de tiempo
// completa se genera siempre, pero las tareas automáticas solo se crean para
// los pasos que son nuestros (o de ambas partes/juzgado) — nunca para los
// que le corresponden a la contraparte. Contra Postgres real en memoria.
const fs = require('fs');
const path = require('path');
jest.mock('../../src/db/client', () => ({ getDb: jest.fn(), withUser: jest.fn() }));
const client = require('../../src/db/client');
const expedientes = require('../../src/repositories/expedientes');
const iterProcesal = require('../../src/repositories/iter_procesal');
const catalogos = require('../../src/repositories/catalogos');
const request = require('supertest');
const express = require('express');
const { adminToken } = require('../helpers');

let db;
beforeAll(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  db = new PGlite();
  await db.waitReady;
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db/etapas-calidad.sql'), 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  client.getDb.mockResolvedValue(db);
  client.withUser.mockImplementation((id, fn) => db.transaction(fn));
  await db.exec(`
    TRUNCATE expediente_etapas, tareas, iter_procesal_plantilla, expediente, clientes, users
      RESTART IDENTITY CASCADE;
    INSERT INTO users (id, nombre, email, password_hash) VALUES (1, 'Admin', 'admin@test.com', 'hash');
    INSERT INTO clientes (id, nombre) VALUES (1, 'Cliente Uno');
    INSERT INTO tipo_proceso (id, nombre) VALUES (1, 'Civil') ON CONFLICT DO NOTHING;
    INSERT INTO subtipo_proceso (id, nombre) VALUES (1, 'General') ON CONFLICT DO NOTHING;
    INSERT INTO tipo_pretension (id, nombre) VALUES (1, 'General') ON CONFLICT DO NOTHING;
    INSERT INTO tipo_proc_subtipo_proc_tipo_pre (id, id_tipo_proceso, id_subtipo_proceso, id_tipo_pretension)
      VALUES (1, 1, 1, 1) ON CONFLICT DO NOTHING;
    INSERT INTO estado_etapa (id, nombre) VALUES (1, 'Pendiente') ON CONFLICT DO NOTHING;
    INSERT INTO estado_tarea (id, nombre) VALUES (1, 'Pendiente') ON CONFLICT DO NOTHING;
    -- calidad_usuario ya viene con datos base del schema; nos apoyamos en Demandante/Demandado.
    INSERT INTO etapas_procesales (id, id_tipo_proceso, nombre_etapa) VALUES
      (1, 1, 'Radicación de la demanda'), (2, 1, 'Contestación de la demanda'), (3, 1, 'Audiencia inicial')
      ON CONFLICT DO NOTHING;
    INSERT INTO calidad_usuario (calidad) VALUES ('Demandante'), ('Demandado')
      ON CONFLICT (calidad) DO NOTHING;
  `);
  const { rows: [demandante] } = await db.query(`SELECT id FROM calidad_usuario WHERE calidad = 'Demandante'`);
  const { rows: [demandado] } = await db.query(`SELECT id FROM calidad_usuario WHERE calidad = 'Demandado'`);
  db.__demandante = Number(demandante.id);
  db.__demandado = Number(demandado.id);

  // 3 pasos: uno nuestro si somos demandante, uno del demandado, uno general (juzgado).
  await db.exec(`
    INSERT INTO iter_procesal_plantilla (id, id_tipo_proc_subtipo_proc_tipo_pre, id_etapa, orden, id_calidad_actor) VALUES
      (1, 1, 1, 1, ${db.__demandante}),
      (2, 1, 2, 2, ${db.__demandado}),
      (3, 1, 3, 3, NULL);
    INSERT INTO tareas_plantilla (id_iter_plantilla, titulo) VALUES
      (1, 'Radicar la demanda'), (2, 'Revisar la contestación'), (3, 'Asistir a la audiencia');
    -- Los ids explícitos de arriba no avanzan la secuencia: sin esto, el
    -- próximo INSERT sin id explícito (por ejemplo desde la API) intentaría
    -- reusar el id=1 y chocaría con la fila que ya existe.
    SELECT setval(pg_get_serial_sequence('iter_procesal_plantilla', 'id'), 3);
  `);
});

async function crearExpediente(idCalidadUsuario) {
  const { rows: [exp] } = await db.query(`
    INSERT INTO expediente (id_usuario, numero_de_expediente, id_cliente, id_calidad_usuario, id_tipo_proc_subtipo_proc_tipo_pre)
    VALUES (1, $1, 1, $2, 1) RETURNING id
  `, [`EXP-CALIDAD-${idCalidadUsuario ?? 'null'}-${Math.random()}`, idCalidadUsuario]);
  return Number(exp.id);
}

describe('Generación de etapas y tareas según la calidad del expediente', () => {
  test('si somos demandante: se genera la tarea del paso propio y del general, no la del demandado', async () => {
    const idExpediente = await crearExpediente(db.__demandante);

    const resultado = await expedientes.generateEtapasFromPlantilla(idExpediente, '1');

    expect(resultado.etapas).toBe(3); // la línea de tiempo completa, siempre
    expect(resultado.tareas).toBe(2); // solo lo propio + lo general
    const { rows: titulos } = await db.query(
      `SELECT titulo FROM tareas WHERE id_expediente = $1 ORDER BY titulo`, [idExpediente]
    );
    expect(titulos.map((t) => t.titulo)).toEqual(['Asistir a la audiencia', 'Radicar la demanda']);
  });

  test('si somos demandado: se genera la tarea del paso propio y del general, no la del demandante', async () => {
    const idExpediente = await crearExpediente(db.__demandado);

    const resultado = await expedientes.generateEtapasFromPlantilla(idExpediente, '1');

    expect(resultado.etapas).toBe(3);
    expect(resultado.tareas).toBe(2);
    const { rows: titulos } = await db.query(
      `SELECT titulo FROM tareas WHERE id_expediente = $1 ORDER BY titulo`, [idExpediente]
    );
    expect(titulos.map((t) => t.titulo)).toEqual(['Asistir a la audiencia', 'Revisar la contestación']);
  });

  test('sin calidad asignada: se comporta como antes de esta funcionalidad (se generan las 3 tareas)', async () => {
    const idExpediente = await crearExpediente(null);

    const resultado = await expedientes.generateEtapasFromPlantilla(idExpediente, '1');

    expect(resultado.etapas).toBe(3);
    expect(resultado.tareas).toBe(3);
  });

  test('la pestaña de etapas marca cuáles son propias, cuáles de la contraparte y cuáles de ambos', async () => {
    const idExpediente = await crearExpediente(db.__demandante);
    await expedientes.generateEtapasFromPlantilla(idExpediente, '1');

    const etapas = await expedientes.findEtapas(idExpediente);

    const porOrden = Object.fromEntries(etapas.map((e) => [e.orden, e.alcance_calidad]));
    expect(porOrden[1]).toBe('propia');       // radicar la demanda: nuestro
    expect(porOrden[2]).toBe('contraparte');  // contestación: del demandado
    expect(porOrden[3]).toBe('ambos');        // audiencia: sin calidad_actor
  });

  test('marcar una materia como revisada no cambia sus pasos, solo la marca', async () => {
    const antes = await catalogos.tipoProcSubtipo.findById(1);
    expect(antes.plantilla_revisada).toBe(false);

    const actualizado = await catalogos.tipoProcSubtipo.setRevisada(1, true, '1');
    expect(actualizado.plantilla_revisada).toBe(true);

    const pasos = await iterProcesal.findAll({ id_combo: 1 });
    expect(pasos).toHaveLength(3);
  });

  test('etiquetar un paso existente con id_calidad_actor y luego devolverlo a "ambos"', async () => {
    const etiquetado = await iterProcesal.update(3, { id_calidad_actor: db.__demandante }, '1');
    expect(etiquetado.id_calidad_actor).toBe(db.__demandante);

    const vuelto = await iterProcesal.update(3, { id_calidad_actor: null }, '1');
    expect(vuelto.id_calidad_actor).toBeNull();
  });
});

// El bug real (columna 'active' inexistente + JOIN de un booleano como si
// fuera FK) solo se veía al ejecutar el SQL de verdad — por eso esta prueba
// pasa por la API completa (Express real), no por repositorios mockeados.
describe('API real de /iter-procesal (antes rota: nunca respondía)', () => {
  let app;
  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.use('/', require('../../src/features/iter-procesal'));
    app.use(require('../../src/middleware/error-handler'));
  });

  test('GET /iter-procesal?id_combo= lista los pasos con su calidad_actor', async () => {
    const res = await request(app).get('/?id_combo=1').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    const propio = res.body.find((p) => p.orden === 1);
    expect(propio.calidad_actor).toBe('Demandante');
  });

  test('POST /iter-procesal crea un paso nuevo (antes: 500, id_etapa nunca se validaba)', async () => {
    const res = await request(app).post('/').set('Authorization', adminToken())
      .send({ id_tipo_proc_subtipo_proc_tipo_pre: 1, id_etapa: 1, orden: 4, id_calidad_actor: db.__demandado });

    expect(res.status).toBe(201);
    expect(res.body.orden).toBe(4);
    expect(res.body.id_calidad_actor).toBe(db.__demandado);
  });

  test('GET /iter-procesal/:id trae un solo paso', async () => {
    const res = await request(app).get('/2').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body.calidad_actor).toBe('Demandado');
  });

  test('PUT /iter-procesal/:id etiqueta el paso, y vuelve a "ambos" con null', async () => {
    const marcado = await request(app).put('/3').set('Authorization', adminToken()).send({ id_calidad_actor: db.__demandante });
    expect(marcado.status).toBe(200);
    expect(marcado.body.id_calidad_actor).toBe(db.__demandante);

    const limpiado = await request(app).put('/3').set('Authorization', adminToken()).send({ id_calidad_actor: null });
    expect(limpiado.status).toBe(200);
    expect(limpiado.body.id_calidad_actor).toBeNull();
  });
});
