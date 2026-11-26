'use strict';
const express = require('express');
const request = require('supertest');
const errorHandler = require('../../src/middleware/error-handler');
const AppError = require('../../src/errors/AppError');

function appQueFalla(err) {
  const app = express();
  app.use(express.json());
  app.get('/falla', (req, res, next) => next(err));
  app.post('/json', (req, res) => res.json(req.body));
  app.use(errorHandler);
  return app;
}
const conCodigo = (code) => Object.assign(new Error('db'), { code });

describe('Manejador de errores', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['23514', 'no está permitido'],
    ['23502', 'Falta un dato obligatorio'],
    ['22P02', 'formato no válido'],
    ['22007', 'fecha'],
    ['22003', 'fuera del rango'],
    ['22001', 'demasiado largo'],
  ])('un error de la base %s (dato inválido) responde 400 con un mensaje claro, no 500', async (codigo, fragmento) => {
    const res = await request(appQueFalla(conCodigo(codigo))).get('/falla');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(fragmento);
  });

  it('duplicado → 409, referencia inexistente → 409', async () => {
    expect((await request(appQueFalla(conCodigo('23505'))).get('/falla')).status).toBe(409);
    expect((await request(appQueFalla(conCodigo('23503'))).get('/falla')).status).toBe(409);
  });

  it('un AppError conserva su estado y mensaje', async () => {
    const res = await request(appQueFalla(new AppError(423, 'Bloqueada'))).get('/falla');
    expect(res.status).toBe(423);
    expect(res.body.message).toBe('Bloqueada');
  });

  it('JSON mal formado → 400', async () => {
    const res = await request(appQueFalla(null)).post('/json').set('Content-Type', 'application/json').send('{"roto":');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/JSON/);
  });

  it('un error desconocido sigue siendo 500 y no revela el detalle', async () => {
    const res = await request(appQueFalla(new Error('secreto interno'))).get('/falla');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secreto');
  });
});
