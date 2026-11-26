'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  financiero: {
    findHonorarios:      jest.fn(),
    findHonorarioById:   jest.fn(),
    createHonorario:     jest.fn(),
    updateHonorario:     jest.fn(),
    softDeleteHonorario: jest.fn(),
    findPagos:           jest.fn(),
    findPagoById:        jest.fn(),
    createPago:          jest.fn(),
    updatePago:          jest.fn(),
    findGastos:          jest.fn(),
    findGastoById:       jest.fn(),
    createGasto:         jest.fn(),
    updateGasto:         jest.fn(),
    softDeleteGasto:     jest.fn(),
    getResumen:          jest.fn(),
  },
  expedientes: {
    findById:         jest.fn(),
    findIdsByUsuario: jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/financiero'));

const HONORARIO = { id: 1, id_expediente: 5, monto_total_pactado: 5000, moneda: 'COP' };
const PAGO      = { id: 1, id_expediente: 5, fecha_pago: '2026-01-10', monto: 1000 };
const GASTO     = { id: 1, id_expediente: 5, fecha_gasto: '2026-01-12', monto: 200, concepto: 'Transporte' };
const RESUMEN   = { ingresos: 5000, egresos: 200, saldo: 4800 };

// Expediente 5 es del abogado 2 (lawyerToken); el 6 es de otro abogado.
const EXP_MIO = { id: 5, id_usuario: 2, id_cliente: 7 };
const EXP_AJENO = { id: 6, id_usuario: 99, id_cliente: 8 };

beforeEach(() => {
  repos.expedientes.findById.mockImplementation(async (id) => (Number(id) === 5 ? EXP_MIO : Number(id) === 6 ? EXP_AJENO : null));
  repos.expedientes.findIdsByUsuario.mockResolvedValue([5]);
  // Por defecto los registros existen y son del expediente 5 (update/delete lo consultan primero).
  repos.financiero.findHonorarioById.mockResolvedValue(HONORARIO);
  repos.financiero.findPagoById.mockResolvedValue(PAGO);
  repos.financiero.findGastoById.mockResolvedValue(GASTO);
});

// ── Honorarios ───────────────────────────────────────────────────────────────

describe('GET /financiero/honorarios', () => {
  it('returns 200 with list', async () => {
    repos.financiero.findHonorarios.mockResolvedValue([HONORARIO]);

    const res = await request(app)
      .get('/honorarios')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/honorarios');
    expect(res.status).toBe(401);
  });
});

describe('GET /financiero/honorarios/:id', () => {
  it('returns 200 when found', async () => {
    repos.financiero.findHonorarioById.mockResolvedValue(HONORARIO);

    const res = await request(app).get('/honorarios/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.findHonorarioById.mockResolvedValue(null);

    const res = await request(app).get('/honorarios/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /financiero/honorarios', () => {
  it('returns 201 when created', async () => {
    repos.financiero.createHonorario.mockResolvedValue(HONORARIO);

    const res = await request(app)
      .post('/honorarios')
      .set('Authorization', lawyerToken())
      .send({ id_expediente: 5, modalidad: 'fijo' });

    expect(res.status).toBe(201);
  });

  it('returns 400 when modalidad is missing or invalid (era un 500 de la base de datos)', async () => {
    for (const cuerpo of [{ id_expediente: 5 }, { id_expediente: 5, modalidad: 'gratis' }]) {
      const res = await request(app).post('/honorarios').set('Authorization', lawyerToken()).send(cuerpo);
      expect(res.status).toBe(400);
    }
    expect(repos.financiero.createHonorario).not.toHaveBeenCalled();
  });

  it('returns 400 when id_expediente missing', async () => {
    const res = await request(app)
      .post('/honorarios')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(400);
  });

  it('returns 403 when client tries to create', async () => {
    const { clientToken } = require('../helpers');
    const res = await request(app)
      .post('/honorarios')
      .set('Authorization', clientToken())
      .send({ id_expediente: 5 });

    expect(res.status).toBe(403);
  });
});

describe('PUT /financiero/honorarios/:id', () => {
  it('returns 200 on update', async () => {
    repos.financiero.updateHonorario.mockResolvedValue({ ...HONORARIO, monto_total_pactado: 6000 });

    const res = await request(app)
      .put('/honorarios/1')
      .set('Authorization', adminToken())
      .send({ monto_total_pactado: 6000 });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.updateHonorario.mockResolvedValue(null);

    const res = await request(app).put('/honorarios/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /financiero/honorarios/:id', () => {
  it('returns 204 on success', async () => {
    repos.financiero.softDeleteHonorario.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/honorarios/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Pagos ─────────────────────────────────────────────────────────────────────

describe('GET /financiero/pagos', () => {
  it('returns 200 with list', async () => {
    repos.financiero.findPagos.mockResolvedValue([PAGO]);

    const res = await request(app).get('/pagos').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });
});

describe('GET /financiero/pagos/:id', () => {
  it('returns 200 when found', async () => {
    repos.financiero.findPagoById.mockResolvedValue(PAGO);

    const res = await request(app).get('/pagos/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.findPagoById.mockResolvedValue(null);

    const res = await request(app).get('/pagos/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /financiero/pagos', () => {
  it('returns 201 when created', async () => {
    repos.financiero.createPago.mockResolvedValue(PAGO);

    const res = await request(app)
      .post('/pagos')
      .set('Authorization', lawyerToken())
      .send({ id_expediente: 5, fecha_pago: '2026-01-10', monto: 1000 });

    expect(res.status).toBe(201);
  });

  it('returns 400 when required fields missing', async () => {
    const res = await request(app)
      .post('/pagos')
      .set('Authorization', adminToken())
      .send({ id_expediente: 5 });

    expect(res.status).toBe(400);
  });
});

describe('PUT /financiero/pagos/:id', () => {
  it('returns 200 on update', async () => {
    repos.financiero.updatePago.mockResolvedValue({ ...PAGO, monto: 1500 });

    const res = await request(app)
      .put('/pagos/1')
      .set('Authorization', adminToken())
      .send({ monto: 1500 });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.updatePago.mockResolvedValue(null);

    const res = await request(app).put('/pagos/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

// ── Gastos ────────────────────────────────────────────────────────────────────

describe('GET /financiero/gastos', () => {
  it('returns 200 with list', async () => {
    repos.financiero.findGastos.mockResolvedValue([GASTO]);

    const res = await request(app).get('/gastos').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });
});

describe('GET /financiero/gastos/:id', () => {
  it('returns 200 when found', async () => {
    repos.financiero.findGastoById.mockResolvedValue(GASTO);

    const res = await request(app).get('/gastos/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.findGastoById.mockResolvedValue(null);

    const res = await request(app).get('/gastos/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /financiero/gastos', () => {
  it('returns 201 when created', async () => {
    repos.financiero.createGasto.mockResolvedValue(GASTO);

    const res = await request(app)
      .post('/gastos')
      .set('Authorization', lawyerToken())
      .send({ id_expediente: 5, fecha_gasto: '2026-01-12', monto: 200 });

    expect(res.status).toBe(201);
  });

  it('returns 400 when required fields missing', async () => {
    const res = await request(app)
      .post('/gastos')
      .set('Authorization', adminToken())
      .send({ id_expediente: 5 });

    expect(res.status).toBe(400);
  });
});

describe('PUT /financiero/gastos/:id', () => {
  it('returns 200 on update', async () => {
    repos.financiero.updateGasto.mockResolvedValue({ ...GASTO, monto: 300 });

    const res = await request(app)
      .put('/gastos/1')
      .set('Authorization', adminToken())
      .send({ monto: 300 });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.financiero.updateGasto.mockResolvedValue(null);

    const res = await request(app).put('/gastos/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /financiero/gastos/:id', () => {
  it('returns 204 on success', async () => {
    repos.financiero.softDeleteGasto.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/gastos/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Resumen ───────────────────────────────────────────────────────────────────

describe('GET /financiero/resumen/:idExpediente', () => {
  it('returns 200 with financial summary', async () => {
    repos.financiero.getResumen.mockResolvedValue(RESUMEN);

    const res = await request(app)
      .get('/resumen/5')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body.saldo).toBe(4800);
    expect(repos.financiero.getResumen).toHaveBeenCalledWith(5);
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/resumen/5');
    expect(res.status).toBe(401);
  });
});

// ── Quien puede ver y tocar la plata ─────────────────────────────────────────

const token = (roles, sub = '2', extra = {}) => 'Bearer ' + require('jsonwebtoken').sign(
  { sub, roles, email: 'x@test.com', active: true, ...extra }, 'test-access-secret', { expiresIn: '1h' },
);

describe('Finanzas: un cliente del portal no ve la plata de nadie', () => {
  const cliente = () => clientToken({ id_cliente: 7 });

  it.each([
    ['/honorarios'], ['/pagos'], ['/gastos'],
    ['/honorarios/1'], ['/pagos/1'], ['/gastos/1'], ['/resumen/5'],
  ])('GET %s → 403', async (ruta) => {
    repos.financiero.findHonorarioById.mockResolvedValue(HONORARIO);
    repos.financiero.findPagoById.mockResolvedValue(PAGO);
    repos.financiero.findGastoById.mockResolvedValue(GASTO);
    const res = await request(app).get(ruta).set('Authorization', cliente());
    expect(res.status).toBe(403);
    expect(repos.financiero.findHonorarios).not.toHaveBeenCalled();
    expect(repos.financiero.getResumen).not.toHaveBeenCalled();
  });
});

describe('Finanzas: cada abogado solo ve lo de sus expedientes', () => {
  it('la lista sin filtro se acota a sus expedientes', async () => {
    repos.financiero.findPagos.mockResolvedValue([]);
    await request(app).get('/pagos').set('Authorization', lawyerToken());
    expect(repos.financiero.findPagos).toHaveBeenCalledWith(expect.objectContaining({ id_expediente_in: [5] }));
  });

  it('el admin y el contador ven todo (sin acotar)', async () => {
    repos.financiero.findPagos.mockResolvedValue([]);
    await request(app).get('/pagos').set('Authorization', adminToken());
    await request(app).get('/pagos').set('Authorization', token(['contador'], '4'));
    for (const call of repos.financiero.findPagos.mock.calls) {
      expect(call[0].id_expediente_in).toBeUndefined();
    }
    expect(repos.financiero.findPagos).toHaveBeenCalledTimes(2);
  });

  it('pedir el expediente de otro → 404', async () => {
    const res = await request(app).get('/honorarios?id_expediente=6').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.financiero.findHonorarios).not.toHaveBeenCalled();
  });

  it('el detalle de un pago de expediente ajeno → 404', async () => {
    repos.financiero.findPagoById.mockResolvedValue({ ...PAGO, id_expediente: 6 });
    const res = await request(app).get('/pagos/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
  });

  it('el resumen de un expediente ajeno → 404', async () => {
    const res = await request(app).get('/resumen/6').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.financiero.getResumen).not.toHaveBeenCalled();
  });

  it('crear un honorario en expediente ajeno → 404 y no se crea', async () => {
    const res = await request(app).post('/honorarios').set('Authorization', lawyerToken())
      .send({ id_expediente: 6, modalidad: 'fijo' });
    expect(res.status).toBe(404);
    expect(repos.financiero.createHonorario).not.toHaveBeenCalled();
  });

  it('modificar un gasto de expediente ajeno → 404 y no se modifica', async () => {
    repos.financiero.findGastoById.mockResolvedValue({ ...GASTO, id_expediente: 6 });
    const res = await request(app).put('/gastos/1').set('Authorization', lawyerToken()).send({ monto: 1 });
    expect(res.status).toBe(404);
    expect(repos.financiero.updateGasto).not.toHaveBeenCalled();
  });

  it('borrar un honorario de expediente ajeno → 404 y no se borra', async () => {
    repos.financiero.findHonorarioById.mockResolvedValue({ ...HONORARIO, id_expediente: 6 });
    const res = await request(app).delete('/honorarios/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.financiero.softDeleteHonorario).not.toHaveBeenCalled();
  });
});

describe('Finanzas: quien puede registrar y cambiar montos', () => {
  const nuevoPago = { id_expediente: 5, fecha_pago: '2026-01-10', monto: 100 };

  it('el contador registra pagos aunque el expediente no sea suyo', async () => {
    repos.financiero.createPago.mockResolvedValue(PAGO);
    const res = await request(app).post('/pagos').set('Authorization', token(['contador'], '4')).send(nuevoPago);
    expect(res.status).toBe(201);
  });

  it('un junior puede consultar pero no registrar pagos → 403', async () => {
    const res = await request(app).post('/pagos').set('Authorization', token(['junior'], '2')).send(nuevoPago);
    expect(res.status).toBe(403);
    expect(repos.financiero.createPago).not.toHaveBeenCalled();
  });

  it('un secretario no puede cambiar montos → 403', async () => {
    repos.financiero.findPagoById.mockResolvedValue(PAGO);
    const res = await request(app).put('/pagos/1').set('Authorization', token(['secretario'], '2')).send({ monto: 1 });
    expect(res.status).toBe(403);
  });

  it('un pago no puede colgarse del honorario de otro expediente → 400', async () => {
    repos.financiero.findHonorarioById.mockResolvedValue({ ...HONORARIO, id: 9, id_expediente: 6 });
    const res = await request(app).post('/pagos').set('Authorization', lawyerToken())
      .send({ ...nuevoPago, id_honorario: 9 });
    expect(res.status).toBe(400);
    expect(repos.financiero.createPago).not.toHaveBeenCalled();
  });
});
