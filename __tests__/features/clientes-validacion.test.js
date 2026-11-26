'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  clientes: {
    findAll: jest.fn(), count: jest.fn(), findById: jest.fn(),
    create: jest.fn(), update: jest.fn(), softDelete: jest.fn(),
  },
  expedientes: { count: jest.fn() },
}));

const request = require('supertest');
const { makeApp, adminToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/clientes'));

describe('Validación de clientes (crear y editar)', () => {
  it('editar: nombre vacío → 400', async () => {
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ nombre: '   ' });
    expect(res.status).toBe(400);
    expect(repos.clientes.update).not.toHaveBeenCalled();
  });

  it('editar: correo mal escrito → 400', async () => {
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ email: 'no-es-correo' });
    expect(res.status).toBe(400);
  });

  it('editar: se puede borrar el correo dejándolo vacío', async () => {
    repos.clientes.update.mockResolvedValue({ id: 1 });
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ email: '' });
    expect(res.status).toBe(200);
  });

  it.each(['PE', 'DNI', 'cc'])('tipo de documento "%s" que la base no acepta → 400 (al crear y al editar)', async (tipo) => {
    const crear = await request(app).post('/').set('Authorization', adminToken()).send({ nombre: 'X', tipo_documento: tipo });
    const editar = await request(app).put('/1').set('Authorization', adminToken()).send({ tipo_documento: tipo });
    expect(crear.status).toBe(400);
    expect(editar.status).toBe(400);
    expect(repos.clientes.create).not.toHaveBeenCalled();
    expect(repos.clientes.update).not.toHaveBeenCalled();
  });

  it('registro civil (RC) sí es válido', async () => {
    repos.clientes.create.mockResolvedValue({ id: 5 });
    const res = await request(app).post('/').set('Authorization', adminToken()).send({ nombre: 'Menor', tipo_documento: 'RC' });
    expect(res.status).toBe(201);
  });
});
