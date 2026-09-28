'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  calendario: {
    findAgenda: jest.fn(),
    findEventos: jest.fn(),
    findEventoById: jest.fn(),
    createEvento: jest.fn(),
    updateEvento: jest.fn(),
    softDeleteEvento: jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/calendario'));

const EVENTO = { id: 1, tipo: 'reunion', titulo: 'Reunión de equipo', fecha: '2027-01-10' };

describe('GET /calendario/agenda', () => {
  it('returns 400 sin fecha_desde/fecha_hasta', async () => {
    const res = await request(app).get('/agenda').set('Authorization', adminToken());
    expect(res.status).toBe(400);
    expect(repos.calendario.findAgenda).not.toHaveBeenCalled();
  });

  it('returns 200 con el rango de fechas', async () => {
    repos.calendario.findAgenda.mockResolvedValue([EVENTO]);
    const res = await request(app)
      .get('/agenda?fecha_desde=2027-01-01&fecha_hasta=2027-01-31')
      .set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('returns 403 para un cliente sin ficha vinculada', async () => {
    const res = await request(app)
      .get('/agenda?fecha_desde=2027-01-01&fecha_hasta=2027-01-31')
      .set('Authorization', clientToken());
    expect(res.status).toBe(403);
    expect(repos.calendario.findAgenda).not.toHaveBeenCalled();
  });
});

describe('GET /calendario/eventos', () => {
  it('returns 200 with list', async () => {
    repos.calendario.findEventos.mockResolvedValue([EVENTO]);
    const res = await request(app).get('/eventos').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });
});

describe('GET /calendario/eventos/:id', () => {
  it('returns 200 when found', async () => {
    repos.calendario.findEventoById.mockResolvedValue(EVENTO);
    const res = await request(app).get('/eventos/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.calendario.findEventoById.mockResolvedValue(null);
    const res = await request(app).get('/eventos/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /calendario/eventos', () => {
  it('returns 201 when created', async () => {
    repos.calendario.createEvento.mockResolvedValue(EVENTO);
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', lawyerToken())
      .send({ tipo: 'reunion', titulo: 'Reunión de equipo', fecha: '2027-01-10' });
    expect(res.status).toBe(201);
  });

  it('returns 400 when tipo is invalid', async () => {
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', adminToken())
      .send({ tipo: 'otra-cosa', titulo: 'x', fecha: '2027-01-10' });
    expect(res.status).toBe(400);
  });

  it('returns 403 when client tries to create', async () => {
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', clientToken())
      .send({ tipo: 'reunion', titulo: 'x', fecha: '2027-01-10' });
    expect(res.status).toBe(403);
  });

  it('returns 201 con hora y duracion_minutos', async () => {
    repos.calendario.createEvento.mockResolvedValue({ ...EVENTO, hora: '10:00', duracion_minutos: 45 });
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', lawyerToken())
      .send({ tipo: 'reunion', titulo: 'Reunión de equipo', fecha: '2027-01-10', hora: '10:00', duracion_minutos: 45 });
    expect(res.status).toBe(201);
    expect(repos.calendario.createEvento).toHaveBeenCalledWith(
      expect.objectContaining({ hora: '10:00', duracion_minutos: 45 }), expect.anything()
    );
  });

  it('returns 400 when duracion_minutos is below 15', async () => {
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', adminToken())
      .send({ tipo: 'reunion', titulo: 'x', fecha: '2027-01-10', duracion_minutos: 5 });
    expect(res.status).toBe(400);
  });

  it('returns 400 when hora has an invalid format', async () => {
    const res = await request(app)
      .post('/eventos')
      .set('Authorization', adminToken())
      .send({ tipo: 'reunion', titulo: 'x', fecha: '2027-01-10', hora: 'diez' });
    expect(res.status).toBe(400);
  });
});

describe('PUT /calendario/eventos/:id', () => {
  it('returns 200 on update', async () => {
    repos.calendario.updateEvento.mockResolvedValue({ ...EVENTO, titulo: 'Actualizado' });
    const res = await request(app)
      .put('/eventos/1')
      .set('Authorization', adminToken())
      .send({ titulo: 'Actualizado' });
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.calendario.updateEvento.mockResolvedValue(null);
    const res = await request(app).put('/eventos/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });

  it('returns 200 al reprogramar hora y duracion_minutos (arrastrar en la agenda)', async () => {
    repos.calendario.updateEvento.mockResolvedValue({ ...EVENTO, hora: '15:30', duracion_minutos: 90 });
    const res = await request(app)
      .put('/eventos/1')
      .set('Authorization', adminToken())
      .send({ fecha: '2027-01-11', hora: '15:30', duracion_minutos: 90 });
    expect(res.status).toBe(200);
    expect(repos.calendario.updateEvento).toHaveBeenCalledWith(
      1, expect.objectContaining({ hora: '15:30', duracion_minutos: 90 }), expect.anything()
    );
  });

  it('returns 400 when duracion_minutos is below 15', async () => {
    const res = await request(app)
      .put('/eventos/1')
      .set('Authorization', adminToken())
      .send({ duracion_minutos: 10 });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /calendario/eventos/:id', () => {
  it('returns 204 on success', async () => {
    repos.calendario.softDeleteEvento.mockResolvedValue({ id: 1 });
    const res = await request(app).delete('/eventos/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});
