'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  notificaciones: {
    findAll:           jest.fn(),
    findById:          jest.fn(),
    create:            jest.fn(),
    update:            jest.fn(),
    softDelete:        jest.fn(),
    findProximasVencer: jest.fn(),
  },
  expedientes: {
    findById:         jest.fn(),
    findIdsByUsuario: jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/notificaciones'));

const NOTIFICACION = { id: 1, id_expediente: 3, id_tipo_notificacion: 1, id_medio_notificacion: 1, descripcion: 'Citación a audiencia' };
const DATOS_MINIMOS = { id_expediente: 3, id_tipo_notificacion: 1, id_medio_notificacion: 1 };
// Expediente 3 es del abogado 2 (lawyerToken); el 4 es de otro abogado.
const EXP_MIO = { id: 3, id_usuario: 2, id_cliente: 7 };
const EXP_AJENO = { id: 4, id_usuario: 99, id_cliente: 8 };

beforeEach(() => {
  repos.expedientes.findById.mockImplementation(async (id) => (Number(id) === 3 ? EXP_MIO : Number(id) === 4 ? EXP_AJENO : null));
  repos.expedientes.findIdsByUsuario.mockResolvedValue([3]);
});

describe('GET /notificaciones/proximas-vencer', () => {
  it('returns 200 with upcoming notifications', async () => {
    repos.notificaciones.findProximasVencer.mockResolvedValue([NOTIFICACION]);

    const res = await request(app)
      .get('/proximas-vencer?dias=10')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.notificaciones.findProximasVencer).toHaveBeenCalledWith(10, {});
  });

  it('defaults to 7 days', async () => {
    repos.notificaciones.findProximasVencer.mockResolvedValue([]);

    await request(app).get('/proximas-vencer').set('Authorization', adminToken());

    expect(repos.notificaciones.findProximasVencer).toHaveBeenCalledWith(7, {});
  });

  it('un abogado solo recibe los vencimientos de sus expedientes', async () => {
    repos.notificaciones.findProximasVencer.mockResolvedValue([]);

    await request(app).get('/proximas-vencer').set('Authorization', lawyerToken());

    expect(repos.notificaciones.findProximasVencer).toHaveBeenCalledWith(7, { id_expediente_in: [3] });
  });

  it('un cliente no puede ver los vencimientos de la firma → 403', async () => {
    const res = await request(app).get('/proximas-vencer').set('Authorization', clientToken({ id_cliente: 7 }));
    expect(res.status).toBe(403);
    expect(repos.notificaciones.findProximasVencer).not.toHaveBeenCalled();
  });
});

describe('GET /notificaciones', () => {
  it('returns 200 with list', async () => {
    repos.notificaciones.findAll.mockResolvedValue([NOTIFICACION]);

    const res = await request(app)
      .get('/?id_expediente=3')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.notificaciones.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_expediente: 3 })
    );
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });

  it('un abogado sin id_expediente queda acotado a sus expedientes', async () => {
    repos.notificaciones.findAll.mockResolvedValue([]);

    const res = await request(app).get('/').set('Authorization', lawyerToken());

    expect(res.status).toBe(200);
    expect(repos.notificaciones.findAll).toHaveBeenCalledWith(expect.objectContaining({ id_expediente_in: [3] }));
  });

  it('un abogado que pide el expediente de otro → 404 y no se consulta', async () => {
    const res = await request(app).get('/?id_expediente=4').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.notificaciones.findAll).not.toHaveBeenCalled();
  });

  it('un cliente no puede listar las notificaciones judiciales → 403', async () => {
    const res = await request(app).get('/?id_expediente=3').set('Authorization', clientToken({ id_cliente: 7 }));
    expect(res.status).toBe(403);
    expect(repos.notificaciones.findAll).not.toHaveBeenCalled();
  });
});

describe('GET /notificaciones/:id', () => {
  it('returns 200 when found', async () => {
    repos.notificaciones.findById.mockResolvedValue(NOTIFICACION);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.notificaciones.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });

  it('un abogado ve la de su expediente', async () => {
    repos.notificaciones.findById.mockResolvedValue(NOTIFICACION);
    const res = await request(app).get('/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(200);
  });

  it('un abogado no ve la del expediente de otro → 404', async () => {
    repos.notificaciones.findById.mockResolvedValue({ ...NOTIFICACION, id_expediente: 4 });
    const res = await request(app).get('/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
  });

  it('un cliente no puede leerla → 403', async () => {
    repos.notificaciones.findById.mockResolvedValue(NOTIFICACION);
    const res = await request(app).get('/1').set('Authorization', clientToken({ id_cliente: 7 }));
    expect(res.status).toBe(403);
  });
});

describe('POST /notificaciones', () => {
  it('returns 201 when created', async () => {
    repos.notificaciones.create.mockResolvedValue(NOTIFICACION);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send(DATOS_MINIMOS);

    expect(res.status).toBe(201);
  });

  it('returns 400 when id_expediente missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_tipo_notificacion: 1, id_medio_notificacion: 1 });

    expect(res.status).toBe(400);
  });

  it('sin tipo o sin medio de notificación → 400 (antes llegaba a la base y salía 500)', async () => {
    for (const falta of ['id_tipo_notificacion', 'id_medio_notificacion']) {
      const datos = { ...DATOS_MINIMOS };
      delete datos[falta];
      const res = await request(app).post('/').set('Authorization', adminToken()).send(datos);
      expect(res.status).toBe(400);
    }
    expect(repos.notificaciones.create).not.toHaveBeenCalled();
  });

  it('una fecha de vencimiento mal escrita → 400', async () => {
    const res = await request(app).post('/').set('Authorization', adminToken()).send({ ...DATOS_MINIMOS, fecha_vencimiento: 'mañana' });
    expect(res.status).toBe(400);
  });

  it('con fechas válidas → 201', async () => {
    repos.notificaciones.create.mockResolvedValue(NOTIFICACION);
    const res = await request(app).post('/').set('Authorization', adminToken())
      .send({ ...DATOS_MINIMOS, fecha_realizacion: '2026-02-01', fecha_surtimiento: '2026-02-04', fecha_vencimiento: '2026-02-20' });
    expect(res.status).toBe(201);
  });

  it('returns 403 when client tries to create', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', clientToken())
      .send(DATOS_MINIMOS);

    expect(res.status).toBe(403);
  });

  it('un abogado no puede crearla en el expediente de otro → 404', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ ...DATOS_MINIMOS, id_expediente: 4 });

    expect(res.status).toBe(404);
    expect(repos.notificaciones.create).not.toHaveBeenCalled();
  });
});

describe('PUT /notificaciones/:id', () => {
  it('returns 200 on update', async () => {
    repos.notificaciones.findById.mockResolvedValue(NOTIFICACION);
    repos.notificaciones.update.mockResolvedValue({ ...NOTIFICACION, descripcion: 'Updated' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ descripcion: 'Updated' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.notificaciones.findById.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });

  it('un abogado no puede modificar la del expediente de otro → 404', async () => {
    repos.notificaciones.findById.mockResolvedValue({ ...NOTIFICACION, id_expediente: 4 });
    const res = await request(app).put('/1').set('Authorization', lawyerToken()).send({ descripcion: 'x' });
    expect(res.status).toBe(404);
    expect(repos.notificaciones.update).not.toHaveBeenCalled();
  });
});

describe('DELETE /notificaciones/:id', () => {
  it('returns 204 on success', async () => {
    repos.notificaciones.findById.mockResolvedValue(NOTIFICACION);
    repos.notificaciones.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });

  it('un abogado no puede borrar la del expediente de otro → 404', async () => {
    repos.notificaciones.findById.mockResolvedValue({ ...NOTIFICACION, id_expediente: 4 });
    const res = await request(app).delete('/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.notificaciones.softDelete).not.toHaveBeenCalled();
  });
});
