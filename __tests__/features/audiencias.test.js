'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: { findById: jest.fn(), findIdsByUsuario: jest.fn() },
  audiencias: {
    findAll:       jest.fn(),
    findById:      jest.fn(),
    create:        jest.fn(),
    update:        jest.fn(),
    softDelete:    jest.fn(),
    findProximas:  jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/audiencias'));

const AUDIENCIA = { id: 1, id_expediente: 7, fecha_audiencia: '2026-03-10', sala: 'Sala 3' };
const EXPEDIENTE_MOCK = { id: 7, id_usuario: 2 };

describe('GET /audiencias/proximas', () => {
  it('returns 200 with upcoming hearings', async () => {
    repos.audiencias.findProximas.mockResolvedValue([AUDIENCIA]);

    const res = await request(app)
      .get('/proximas?dias=14')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.audiencias.findProximas).toHaveBeenCalledWith(14);
  });

  it('defaults to 30 days', async () => {
    repos.audiencias.findProximas.mockResolvedValue([]);

    await request(app).get('/proximas').set('Authorization', adminToken());

    expect(repos.audiencias.findProximas).toHaveBeenCalledWith(30);
  });
});

describe('GET /audiencias', () => {
  it('returns 200 with list', async () => {
    repos.audiencias.findAll.mockResolvedValue([AUDIENCIA]);

    const res = await request(app)
      .get('/?id_expediente=7')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.audiencias.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_expediente: 7 })
    );
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });
});

describe('GET /audiencias/:id', () => {
  it('returns 200 when found', async () => {
    repos.audiencias.findById.mockResolvedValue(AUDIENCIA);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body.sala).toBe('Sala 3');
  });

  it('returns 404 when not found', async () => {
    repos.audiencias.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /audiencias', () => {
  it('returns 201 when created', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.audiencias.create.mockResolvedValue(AUDIENCIA);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ id_expediente: 7, fecha_programada: '2026-03-10T10:00:00', tipo_audiencia: 'Audiencia inicial' });

    expect(res.status).toBe(201);
  });

  it('returns 400 when id_expediente missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ fecha_programada: '2026-03-10T10:00:00' });

    expect(res.status).toBe(400);
  });

  it('returns 400 when fecha_programada missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_expediente: 7 });

    expect(res.status).toBe(400);
  });

  it('returns 403 when client tries to create', async () => {
    const { clientToken } = require('../helpers');
    const res = await request(app)
      .post('/')
      .set('Authorization', clientToken())
      .send({ id_expediente: 7, fecha_programada: '2026-03-10T10:00:00' });

    expect(res.status).toBe(403);
  });
});

describe('PUT /audiencias/:id', () => {
  it('returns 200 on update', async () => {
    repos.audiencias.findById.mockResolvedValue(AUDIENCIA);
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.audiencias.update.mockResolvedValue({ ...AUDIENCIA, sala: 'Sala 5' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ sala: 'Sala 5' });

    expect(res.status).toBe(200);
    expect(res.body.sala).toBe('Sala 5');
  });

  it('returns 404 when not found', async () => {
    repos.audiencias.update.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /audiencias/:id', () => {
  it('returns 204 on success', async () => {
    repos.audiencias.findById.mockResolvedValue(AUDIENCIA);
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.audiencias.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

describe('Audiencias: privacidad', () => {
  const miToken = () => clientToken({ id_cliente: 7 });
  const CON_NOTAS = { ...AUDIENCIA, observaciones: 'estrategia interna', asistentes: 'Dr. X', tipo_audiencia: 'Inicial' };

  it('las próximas: un cliente no las ve → 403', async () => {
    const res = await request(app).get('/proximas').set('Authorization', miToken());
    expect(res.status).toBe(403);
    expect(repos.audiencias.findProximas).not.toHaveBeenCalled();
  });

  it('las próximas: un abogado solo recibe las de sus expedientes', async () => {
    repos.audiencias.findProximas.mockResolvedValue([
      { id: 1, id_expediente: 7 }, { id: 2, id_expediente: 8 },
    ]);
    repos.expedientes.findIdsByUsuario.mockResolvedValue([7]);
    const res = await request(app).get('/proximas').set('Authorization', lawyerToken());
    expect(res.status).toBe(200);
    expect(res.body.map((a) => a.id)).toEqual([1]);
  });

  it('las próximas: el admin las ve todas', async () => {
    repos.audiencias.findProximas.mockResolvedValue([{ id: 1, id_expediente: 7 }, { id: 2, id_expediente: 8 }]);
    const res = await request(app).get('/proximas').set('Authorization', adminToken());
    expect(res.body).toHaveLength(2);
  });

  it('el cliente ve su audiencia sin las notas internas (lista)', async () => {
    repos.expedientes.findById.mockResolvedValue({ id: 7, id_usuario: 2, id_cliente: 7 });
    repos.audiencias.findAll.mockResolvedValue([CON_NOTAS]);
    const res = await request(app).get('/?id_expediente=7').set('Authorization', miToken());
    expect(res.status).toBe(200);
    expect(res.body[0].tipo_audiencia).toBe('Inicial');
    expect(res.body[0]).not.toHaveProperty('observaciones');
    expect(res.body[0]).not.toHaveProperty('asistentes');
  });

  it('el cliente ve su audiencia sin las notas internas (detalle)', async () => {
    repos.expedientes.findById.mockResolvedValue({ id: 7, id_usuario: 2, id_cliente: 7 });
    repos.audiencias.findById.mockResolvedValue(CON_NOTAS);
    const res = await request(app).get('/1').set('Authorization', miToken());
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('observaciones');
  });

  it('el equipo sí ve las notas', async () => {
    repos.expedientes.findById.mockResolvedValue({ id: 7, id_usuario: 2, id_cliente: 7 });
    repos.audiencias.findById.mockResolvedValue(CON_NOTAS);
    const res = await request(app).get('/1').set('Authorization', lawyerToken());
    expect(res.body.observaciones).toBe('estrategia interna');
  });
});
