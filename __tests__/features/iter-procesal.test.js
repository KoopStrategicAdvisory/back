'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  iterProcesal: {
    findAll:                  jest.fn(),
    findById:                 jest.fn(),
    create:                   jest.fn(),
    update:                   jest.fn(),
    softDelete:               jest.fn(),
    findTareasByIter:         jest.fn(),
    createTareaPlantilla:     jest.fn(),
    updateTareaPlantilla:     jest.fn(),
    softDeleteTareaPlantilla: jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/iter-procesal'));

const ITER   = { id: 1, nombre: 'Proceso civil ordinario', id_combo: 2 };
const TAREA  = { id: 5, titulo: 'Presentar demanda', id_iter_procesal_plantilla: 1 };

describe('GET /iter-procesal', () => {
  it('returns 200 with list', async () => {
    repos.iterProcesal.findAll.mockResolvedValue([ITER]);

    const res = await request(app).get('/').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('filters by id_combo', async () => {
    repos.iterProcesal.findAll.mockResolvedValue([]);

    await request(app).get('/?id_combo=2').set('Authorization', adminToken());

    expect(repos.iterProcesal.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_combo: 2 })
    );
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });
});

describe('GET /iter-procesal/:id', () => {
  it('returns 200 when found', async () => {
    repos.iterProcesal.findById.mockResolvedValue(ITER);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.iterProcesal.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

const PASO_VALIDO = { id_tipo_proc_subtipo_proc_tipo_pre: 2, id_etapa: 5, orden: 1 };

describe('POST /iter-procesal', () => {
  it('returns 201 when admin creates iter', async () => {
    repos.iterProcesal.create.mockResolvedValue(ITER);

    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send(PASO_VALIDO);

    expect(res.status).toBe(201);
  });

  // Antes 'nombre' era el único campo requerido pero el repositorio nunca lo
  // lee — el 400 real ocurría por falta de id_etapa (NOT NULL en el esquema),
  // que antes ni siquiera se validaba (terminaba en 500, no en 400).
  it('returns 400 when id_etapa missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_tipo_proc_subtipo_proc_tipo_pre: 2, orden: 1 });

    expect(res.status).toBe(400);
    expect(repos.iterProcesal.create).not.toHaveBeenCalled();
  });

  it('returns 400 when id_tipo_proc_subtipo_proc_tipo_pre missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_etapa: 5, orden: 1 });

    expect(res.status).toBe(400);
  });

  it('returns 403 when lawyer tries to create', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send(PASO_VALIDO);

    expect(res.status).toBe(403);
  });

  it('accepts id_calidad_actor (a quién le corresponde el paso)', async () => {
    repos.iterProcesal.create.mockResolvedValue({ ...ITER, id_calidad_actor: 2 });

    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ ...PASO_VALIDO, id_calidad_actor: 2 });

    expect(res.status).toBe(201);
    expect(repos.iterProcesal.create).toHaveBeenCalledWith(
      expect.objectContaining({ id_calidad_actor: 2 }), '1'
    );
  });

  it('returns 400 when id_calidad_actor is not a valid id', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ ...PASO_VALIDO, id_calidad_actor: 'demandado' });

    expect(res.status).toBe(400);
    expect(repos.iterProcesal.create).not.toHaveBeenCalled();
  });
});

describe('PUT /iter-procesal/:id', () => {
  it('returns 200 on update', async () => {
    repos.iterProcesal.update.mockResolvedValue({ ...ITER, nombre: 'Updated' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ nombre: 'Updated' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.iterProcesal.update.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });

  it('permite volver a "ambas partes / juzgado" mandando id_calidad_actor null', async () => {
    repos.iterProcesal.update.mockResolvedValue({ ...ITER, id_calidad_actor: null });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ id_calidad_actor: null });

    expect(res.status).toBe(200);
    expect(repos.iterProcesal.update).toHaveBeenCalledWith(1, { id_calidad_actor: null }, '1');
  });

  // Regresión: la ruta solo aceptaba 'admin', dejando a todo el equipo
  // jurídico (abogado, socio, asociado, junior, paralegal) sin poder usar la
  // pantalla "Plantillas de trámite" que el menú SÍ les muestra.
  it('un abogado también puede etiquetar un paso (antes: 403)', async () => {
    repos.iterProcesal.update.mockResolvedValue({ ...ITER, id_calidad_actor: 2 });

    const res = await request(app)
      .put('/1')
      .set('Authorization', lawyerToken())
      .send({ id_calidad_actor: 2 });

    expect(res.status).toBe(200);
  });
});

describe('DELETE /iter-procesal/:id', () => {
  it('returns 204 on success', async () => {
    repos.iterProcesal.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Tareas plantilla ───────────────────────────────────────────────────────

describe('GET /iter-procesal/:id/tareas', () => {
  it('returns 200 with list of tareas plantilla', async () => {
    repos.iterProcesal.findTareasByIter.mockResolvedValue([TAREA]);

    const res = await request(app).get('/1/tareas').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(repos.iterProcesal.findTareasByIter).toHaveBeenCalledWith(1, { active: true });
  });
});

describe('POST /iter-procesal/:id/tareas', () => {
  it('returns 201 when tarea created', async () => {
    repos.iterProcesal.createTareaPlantilla.mockResolvedValue(TAREA);

    const res = await request(app)
      .post('/1/tareas')
      .set('Authorization', adminToken())
      .send({ titulo: 'Presentar demanda', orden: 1 });

    expect(res.status).toBe(201);
    expect(repos.iterProcesal.createTareaPlantilla).toHaveBeenCalledWith(
      expect.objectContaining({ id_iter_plantilla: 1 }), '1'
    );
  });

  it('el repositorio recibe el nombre de campo que de verdad usa (regresión: antes llegaba vacío y siempre fallaba)', async () => {
    repos.iterProcesal.createTareaPlantilla.mockResolvedValue(TAREA);
    await request(app).post('/7/tareas').set('Authorization', adminToken()).send({ titulo: 'x' });
    const enviado = repos.iterProcesal.createTareaPlantilla.mock.calls[0][0];
    expect(enviado.id_iter_plantilla).toBe(7);
    expect(enviado).not.toHaveProperty('id_iter_procesal_plantilla');
  });

  it.each(['S', 'true', '1'])('dias_habiles "%s" no es H, C ni M → 400', async (valor) => {
    const res = await request(app).post('/1/tareas').set('Authorization', adminToken()).send({ titulo: 'x', dias_habiles: valor });
    expect(res.status).toBe(400);
    expect(repos.iterProcesal.createTareaPlantilla).not.toHaveBeenCalled();
  });

  it('dias_desde_etapa negativo → 400', async () => {
    const res = await request(app).post('/1/tareas').set('Authorization', adminToken()).send({ titulo: 'x', dias_desde_etapa: -3 });
    expect(res.status).toBe(400);
  });

  it('H, C y M son válidos', async () => {
    repos.iterProcesal.createTareaPlantilla.mockResolvedValue(TAREA);
    for (const d of ['H', 'C', 'M']) {
      const res = await request(app).post('/1/tareas').set('Authorization', adminToken()).send({ titulo: 'x', dias_habiles: d, dias_desde_etapa: 5 });
      expect(res.status).toBe(201);
    }
  });

  it('returns 400 when titulo missing', async () => {
    const res = await request(app)
      .post('/1/tareas')
      .set('Authorization', adminToken())
      .send({ orden: 1 });

    expect(res.status).toBe(400);
  });
});

describe('DELETE /iter-procesal/:id/tareas/:tareaId', () => {
  it('returns 204 on success', async () => {
    repos.iterProcesal.softDeleteTareaPlantilla.mockResolvedValue({ id: 5 });

    const res = await request(app)
      .delete('/1/tareas/5')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });

  it('returns 404 when not found', async () => {
    repos.iterProcesal.softDeleteTareaPlantilla.mockResolvedValue(null);

    const res = await request(app)
      .delete('/1/tareas/99')
      .set('Authorization', adminToken());

    expect(res.status).toBe(404);
  });
});
