'use strict';
// Seguridad transversal: quién puede llamar a la API (CORS), frenar intentos
// repetidos, y la agenda según quién la pide.

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: { findIdsByUsuario: jest.fn(), findById: jest.fn() },
  calendario: { findAgenda: jest.fn(), findEventos: jest.fn() },
}));

const express = require('express');
const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');
const { origenPermitido } = require('../../src/middleware/cors-origins');
const { rateLimit, reiniciarLimites } = require('../../src/middleware/rate-limit');

// ── CORS ────────────────────────────────────────────────────────────────────

describe('CORS: qué páginas pueden llamar a la API con la sesión', () => {
  const guardado = { ...process.env };
  afterEach(() => { process.env = { ...guardado }; });

  test('la dirección pública de la aplicación (FRONTEND_URL) sí', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.koop.co/';
    expect(origenPermitido('https://app.koop.co')).toBe(true);
  });

  test('una página ajena NO (aunque tenga sesión abierta el usuario)', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.koop.co';
    expect(origenPermitido('https://sitio-malicioso.example')).toBe(false);
  });

  test('un dominio que solo "parece" el nuestro NO', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.koop.co';
    expect(origenPermitido('https://app.koop.co.evil.example')).toBe(false);
    expect(origenPermitido('https://evilapp.koop.co')).toBe(false);
  });

  test('CORS_ORIGINS permite direcciones adicionales', () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.koop.co';
    process.env.CORS_ORIGINS = 'https://www.koop.co, https://otra.koop.co';
    expect(origenPermitido('https://www.koop.co')).toBe(true);
    expect(origenPermitido('https://otra.koop.co')).toBe(true);
  });

  test('localhost solo se permite fuera de producción', () => {
    delete process.env.FRONTEND_URL;
    process.env.NODE_ENV = 'development';
    expect(origenPermitido('http://localhost:5173')).toBe(true);
    process.env.NODE_ENV = 'production';
    expect(origenPermitido('http://localhost:5173')).toBe(false);
  });

  test('sin cabecera Origin (servidor a servidor, curl) no se bloquea', () => {
    process.env.NODE_ENV = 'production';
    expect(origenPermitido(undefined)).toBe(true);
  });

  test('el origen igual al propio servidor siempre vale', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.FRONTEND_URL;
    expect(origenPermitido('https://api.koop.co', 'api.koop.co')).toBe(true);
    expect(origenPermitido('https://otro.example', 'api.koop.co')).toBe(false);
  });
});

// ── Límite de intentos ──────────────────────────────────────────────────────

describe('Límite de intentos', () => {
  const guardado = process.env.NODE_ENV;
  beforeEach(() => { process.env.NODE_ENV = 'development'; reiniciarLimites(); });
  afterEach(() => { process.env.NODE_ENV = guardado; });

  function appConLimite(opciones, respuesta = (req, res) => res.status(401).json({ message: 'no' })) {
    const app = express();
    app.use(express.json());
    app.post('/probar', rateLimit({ nombre: 'prueba', ...opciones }), respuesta);
    return app;
  }

  test('pasado el máximo responde 429 con Retry-After', async () => {
    const app = appConLimite({ ventanaMs: 60000, max: 3 });
    for (let i = 0; i < 3; i += 1) expect((await request(app).post('/probar')).status).toBe(401);
    const res = await request(app).post('/probar');
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('soloFallos: los aciertos no gastan intentos', async () => {
    const app = appConLimite({ ventanaMs: 60000, max: 2, soloFallos: true }, (req, res) => (
      req.body.bien ? res.status(200).json({ ok: true }) : res.status(401).json({ message: 'no' })
    ));
    for (let i = 0; i < 5; i += 1) expect((await request(app).post('/probar').send({ bien: true })).status).toBe(200);
    expect((await request(app).post('/probar').send({})).status).toBe(401);
    expect((await request(app).post('/probar').send({})).status).toBe(401);
    expect((await request(app).post('/probar').send({})).status).toBe(429);
    // ni siquiera acertando después: la ventana ya está agotada
    expect((await request(app).post('/probar').send({ bien: true })).status).toBe(429);
  });

  test('la clave separa a cada cuenta: bloquear una no bloquea a las demás', async () => {
    const app = appConLimite({ ventanaMs: 60000, max: 1, clave: (req) => req.body.email });
    expect((await request(app).post('/probar').send({ email: 'a@x.co' })).status).toBe(401);
    expect((await request(app).post('/probar').send({ email: 'a@x.co' })).status).toBe(429);
    expect((await request(app).post('/probar').send({ email: 'b@x.co' })).status).toBe(401);
  });

  test('la ventana vence y se puede volver a intentar', async () => {
    jest.useFakeTimers({ now: Date.now(), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval'] });
    try {
      const app = appConLimite({ ventanaMs: 1000, max: 1 });
      expect((await request(app).post('/probar')).status).toBe(401);
      expect((await request(app).post('/probar')).status).toBe(429);
      jest.setSystemTime(Date.now() + 1500);
      expect((await request(app).post('/probar')).status).toBe(401);
    } finally {
      jest.useRealTimers();
    }
  });

  test('en las pruebas (NODE_ENV=test) queda desactivado', async () => {
    process.env.NODE_ENV = 'test';
    const app = appConLimite({ ventanaMs: 60000, max: 1 });
    for (let i = 0; i < 4; i += 1) expect((await request(app).post('/probar')).status).toBe(401);
  });
});

// ── Agenda según quién la pide ──────────────────────────────────────────────

describe('Agenda del calendario: cada rol ve lo que le corresponde', () => {
  const app = makeApp(require('../../src/features/calendario'));
  const rango = 'fecha_desde=2026-09-01&fecha_hasta=2026-09-30';

  beforeEach(() => {
    repos.calendario.findAgenda.mockResolvedValue([]);
    repos.calendario.findEventos.mockResolvedValue([]);
    repos.expedientes.findIdsByUsuario.mockResolvedValue([3, 4]);
  });

  test('un abogado recibe la agenda acotada a SUS expedientes, aunque pida la de otra persona', async () => {
    const res = await request(app).get(`/agenda?${rango}&id_usuario=77`).set('Authorization', lawyerToken());
    expect(res.status).toBe(200);
    expect(repos.calendario.findAgenda).toHaveBeenCalledWith(expect.objectContaining({ id_expediente_in: [3, 4] }));
  });

  test('un abogado que pide el expediente de otro → 404', async () => {
    const res = await request(app).get(`/agenda?${rango}&id_expediente=99`).set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.calendario.findAgenda).not.toHaveBeenCalled();
  });

  test('el admin ve toda la firma (sin acotar)', async () => {
    await request(app).get(`/agenda?${rango}`).set('Authorization', adminToken());
    expect(repos.calendario.findAgenda.mock.calls[0][0].id_expediente_in).toBeUndefined();
  });

  test('el cliente pide su agenda por su propio id_cliente (y el repositorio ya no le manda tareas)', async () => {
    await request(app).get(`/agenda?${rango}`).set('Authorization', clientToken({ id_cliente: 7 }));
    expect(repos.calendario.findAgenda).toHaveBeenCalledWith(expect.objectContaining({ id_cliente: 7 }));
  });

  test('una cuenta sin ningún rol → 403', async () => {
    const res = await request(app).get(`/agenda?${rango}`).set('Authorization', lawyerToken({ roles: [] }));
    expect(res.status).toBe(403);
    const eventos = await request(app).get('/eventos').set('Authorization', lawyerToken({ roles: [] }));
    expect(eventos.status).toBe(403);
  });

  test('los eventos ligados al expediente de otro abogado no se listan', async () => {
    repos.calendario.findEventos.mockResolvedValue([
      { id: 1, id_expediente: 3 }, { id: 2, id_expediente: 99 }, { id: 3, id_expediente: null },
    ]);
    const res = await request(app).get('/eventos').set('Authorization', lawyerToken());
    expect(res.body.map((e) => e.id)).toEqual([1, 3]);
  });
});
