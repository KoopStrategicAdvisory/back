'use strict';

process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';

jest.mock('../../src/repositories', () => ({
  users: {
    findByEmail: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    updateLastLogin: jest.fn(),
    incrementFailedAttempts: jest.fn(),
    lockUntil: jest.fn(),
    resetFailedAttempts: jest.fn(),
    setPasswordReset: jest.fn(),
    updatePassword: jest.fn(),
    setEmailVerified: jest.fn(),
    resetPendingRegistration: jest.fn(),
    addRole: jest.fn(),
    update: jest.fn(),
  },
  clientes: { findByDocumento: jest.fn(), findById: jest.fn() },
  catalogos: { roles: { findAll: jest.fn().mockResolvedValue([]) } },
}));

jest.mock('../../src/db/client', () => ({
  getDb: jest.fn(),
  withUser: jest.fn(),
}));

const request   = require('supertest');
const bcrypt    = require('bcrypt');
const jwt       = require('jsonwebtoken');
const { makeApp, adminToken, clientToken, refreshToken } = require('../helpers');
const repos     = require('../../src/repositories');
const dbClient  = require('../../src/db/client');

const app = makeApp(require('../../src/features/auth'));

// ─── Register ──────────────────────────────────────────────────────────────

describe('POST /register', () => {
  it('returns 201 and pending activation message', async () => {
    repos.users.findByEmail.mockResolvedValue(null);
    repos.users.create.mockResolvedValue({ id: 1, nombre: 'Ana', email: 'ana@test.com', active: false });

    const res = await request(app).post('/register').send({
      nombre: 'Ana', email: 'ana@test.com', password: 'secret123',
    });

    expect(res.status).toBe(201);
    expect(res.body.pendingActivation).toBe(true);
    expect(res.body.user.email).toBe('ana@test.com');
    expect(repos.users.create).toHaveBeenCalledTimes(1);
  });

  it('returns 409 when email already belongs to an active account', async () => {
    repos.users.findByEmail.mockResolvedValue({ id: 1, email: 'ana@test.com', active: true });

    const res = await request(app).post('/register').send({
      nombre: 'Ana', email: 'ana@test.com', password: 'secret123',
    });

    expect(res.status).toBe(409);
    expect(repos.users.create).not.toHaveBeenCalled();
  });

  // Reintento muy común: la persona se registra dos veces con el mismo correo
  // sin haber activado la cuenta. Se retoma esa fila en vez de dar un 409.
  it('reuses the pending (not yet active) registration with the same email', async () => {
    const pendiente = { id: 7, email: 'ana@test.com', active: false };
    repos.users.findByEmail.mockResolvedValue(pendiente);
    repos.users.resetPendingRegistration.mockResolvedValue({ ...pendiente, nombre: 'Ana' });

    const res = await request(app).post('/register').send({
      nombre: 'Ana', email: 'ana@test.com', password: 'secret123',
    });

    expect(res.status).toBe(201);
    expect(repos.users.resetPendingRegistration).toHaveBeenCalledWith(7, expect.objectContaining({ nombre: 'Ana' }));
    expect(repos.users.create).not.toHaveBeenCalled();
  });

  it('returns 400 when email is invalid', async () => {
    const res = await request(app).post('/register').send({
      nombre: 'Ana', email: 'not-an-email', password: 'secret123',
    });
    expect(res.status).toBe(400);
    expect(res.body.errors).toBeDefined();
  });

  it('returns 400 when password is too short', async () => {
    const res = await request(app).post('/register').send({
      nombre: 'Ana', email: 'ana@test.com', password: '1234',
    });
    expect(res.status).toBe(400);
  });
});

// ─── Login ─────────────────────────────────────────────────────────────────

describe('POST /login', () => {
  let passwordHash;

  beforeAll(async () => {
    passwordHash = await bcrypt.hash('secret123', 1);
  });

  it('returns 200 with accessToken on valid credentials', async () => {
    repos.users.findByEmail.mockResolvedValue({
      id: 1, nombre: 'Ana', email: 'ana@test.com',
      password_hash: passwordHash, active: true,
      locked_until: null, roles: [{ nombre: 'admin' }],
    });
    repos.users.resetFailedAttempts.mockResolvedValue();
    repos.users.updateLastLogin.mockResolvedValue();

    const res = await request(app).post('/login').send({ email: 'ana@test.com', password: 'secret123' });

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.email).toBe('ana@test.com');
    expect(res.headers['set-cookie']).toBeDefined();
  });

  it('returns 401 when user not found', async () => {
    repos.users.findByEmail.mockResolvedValue(null);

    const res = await request(app).post('/login').send({ email: 'nope@test.com', password: 'secret123' });

    expect(res.status).toBe(401);
  });

  it('returns 401 when password is wrong', async () => {
    repos.users.findByEmail.mockResolvedValue({
      id: 1, email: 'ana@test.com', password_hash: passwordHash,
      active: true, locked_until: null, roles: [],
    });
    repos.users.incrementFailedAttempts.mockResolvedValue(1);

    const res = await request(app).post('/login').send({ email: 'ana@test.com', password: 'wrong' });

    expect(res.status).toBe(401);
    expect(repos.users.incrementFailedAttempts).toHaveBeenCalled();
  });

  it('returns 403 when account is inactive', async () => {
    repos.users.findByEmail.mockResolvedValue({
      id: 1, email: 'ana@test.com', password_hash: passwordHash,
      active: false, locked_until: null, roles: [],
    });

    const res = await request(app).post('/login').send({ email: 'ana@test.com', password: 'secret123' });

    expect(res.status).toBe(403);
  });

  it('returns 423 when account is locked', async () => {
    repos.users.findByEmail.mockResolvedValue({
      id: 1, email: 'ana@test.com', password_hash: passwordHash,
      active: true, locked_until: new Date(Date.now() + 60000), roles: [],
    });

    const res = await request(app).post('/login').send({ email: 'ana@test.com', password: 'secret123' });

    expect(res.status).toBe(423);
  });

  it('returns 400 when body is missing', async () => {
    const res = await request(app).post('/login').send({});
    expect(res.status).toBe(400);
  });
});

// ─── Logout ────────────────────────────────────────────────────────────────

describe('POST /logout', () => {
  it('returns 200 and clears refreshToken cookie', async () => {
    const res = await request(app).post('/logout');
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/logout/i);
  });
});

// ─── Me ────────────────────────────────────────────────────────────────────

describe('GET /me', () => {
  it('returns 200 with user data when authenticated', async () => {
    repos.users.findById.mockResolvedValue({
      id: 1, nombre: 'Ana', email: 'ana@test.com', active: true, roles: [],
    });

    const res = await request(app).get('/me').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe('Ana');
    expect(res.body.password_hash).toBeUndefined();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/me');
    expect(res.status).toBe(401);
  });

  it('returns 404 when user no longer exists', async () => {
    repos.users.findById.mockResolvedValue(null);

    const res = await request(app).get('/me').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

// ─── Mi cuenta: editar mis datos ───────────────────────────────────────────

describe('PUT /me', () => {
  const USUARIO = { id: 1, nombre: 'Ana', email: 'ana@test.com', active: true, roles: [], password_hash: 'x' };

  it('actualiza el teléfono, el cargo y la tarjeta profesional del equipo', async () => {
    repos.users.update.mockResolvedValue({ id: 1 });
    repos.users.findById.mockResolvedValue(USUARIO);

    const res = await request(app).put('/me').set('Authorization', adminToken())
      .send({ telefono_principal: '300 111 2222', cargo: 'Socia', numero_tarjeta_prof: 'TP-123' });

    expect(res.status).toBe(200);
    expect(repos.users.update).toHaveBeenCalledWith(
      expect.any(Number),
      { telefono_principal: '300 111 2222', cargo: 'Socia', numero_tarjeta_prof: 'TP-123', tarjeta_profesional: true },
      expect.anything()
    );
    expect(res.body.password_hash).toBeUndefined();
  });

  it('un cliente solo puede cambiar su teléfono: cargo y tarjeta se ignoran', async () => {
    repos.users.update.mockResolvedValue({ id: 1 });
    repos.users.findById.mockResolvedValue(USUARIO);

    const res = await request(app).put('/me').set('Authorization', clientToken())
      .send({ telefono_principal: '310 000 0000', cargo: 'Socio', numero_tarjeta_prof: 'TP-9' });

    expect(res.status).toBe(200);
    expect(repos.users.update).toHaveBeenCalledWith(expect.any(Number), { telefono_principal: '310 000 0000' }, expect.anything());
  });

  it('no deja cambiar el correo, el rol ni el estado de la cuenta', async () => {
    repos.users.update.mockResolvedValue({ id: 1 });
    repos.users.findById.mockResolvedValue(USUARIO);

    await request(app).put('/me').set('Authorization', adminToken())
      .send({ email: 'otro@test.com', active: false, roles: ['super_admin'], telefono_principal: '1' });

    expect(repos.users.update).toHaveBeenCalledWith(expect.any(Number), { telefono_principal: '1' }, expect.anything());
  });

  it('un texto vacío borra el dato (queda en null)', async () => {
    repos.users.update.mockResolvedValue({ id: 1 });
    repos.users.findById.mockResolvedValue(USUARIO);

    await request(app).put('/me').set('Authorization', adminToken()).send({ telefono_principal: '  ' });
    expect(repos.users.update).toHaveBeenCalledWith(expect.any(Number), { telefono_principal: null }, expect.anything());
  });

  it('returns 400 when el teléfono es demasiado largo', async () => {
    const res = await request(app).put('/me').set('Authorization', adminToken())
      .send({ telefono_principal: '1'.repeat(31) });
    expect(res.status).toBe(400);
    expect(repos.users.update).not.toHaveBeenCalled();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).put('/me').send({ telefono_principal: '1' });
    expect(res.status).toBe(401);
  });
});

// ─── Mi cuenta: cambiar contraseña ─────────────────────────────────────────

describe('POST /change-password', () => {
  let hashActual;
  beforeAll(async () => { hashActual = await bcrypt.hash('ClaveActual1', 1); });

  const usuario = () => ({ id: 1, active: true, password_hash: hashActual, locked_until: null });

  it('cambia la contraseña cuando la actual es correcta', async () => {
    repos.users.findById.mockResolvedValue(usuario());
    repos.users.updatePassword.mockResolvedValue({ id: 1 });

    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'ClaveActual1', new_password: 'ClaveNueva99' });

    expect(res.status).toBe(200);
    const [, nuevoHash] = repos.users.updatePassword.mock.calls[0];
    expect(await bcrypt.compare('ClaveNueva99', nuevoHash)).toBe(true);
    expect(repos.users.resetFailedAttempts).toHaveBeenCalled();
  });

  it('returns 400 (no 401) cuando la contraseña actual es incorrecta, y cuenta el intento', async () => {
    repos.users.findById.mockResolvedValue(usuario());
    repos.users.incrementFailedAttempts.mockResolvedValue(1);

    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'Equivocada1', new_password: 'ClaveNueva99' });

    expect(res.status).toBe(400);
    expect(repos.users.incrementFailedAttempts).toHaveBeenCalled();
    expect(repos.users.updatePassword).not.toHaveBeenCalled();
  });

  it('bloquea la cuenta al quinto intento fallido', async () => {
    repos.users.findById.mockResolvedValue(usuario());
    repos.users.incrementFailedAttempts.mockResolvedValue(5);

    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'Equivocada1', new_password: 'ClaveNueva99' });

    expect(res.status).toBe(423);
    expect(repos.users.lockUntil).toHaveBeenCalled();
  });

  it('returns 423 si la cuenta ya está bloqueada, sin probar la contraseña', async () => {
    repos.users.findById.mockResolvedValue({ ...usuario(), locked_until: new Date(Date.now() + 60000).toISOString() });

    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'ClaveActual1', new_password: 'ClaveNueva99' });

    expect(res.status).toBe(423);
    expect(repos.users.updatePassword).not.toHaveBeenCalled();
  });

  it('returns 400 when la contraseña nueva es igual a la actual', async () => {
    repos.users.findById.mockResolvedValue(usuario());

    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'ClaveActual1', new_password: 'ClaveActual1' });

    expect(res.status).toBe(400);
    expect(repos.users.updatePassword).not.toHaveBeenCalled();
  });

  it('returns 400 when la contraseña nueva es muy corta', async () => {
    const res = await request(app).post('/change-password').set('Authorization', adminToken())
      .send({ current_password: 'ClaveActual1', new_password: 'corta' });
    expect(res.status).toBe(400);
    expect(repos.users.updatePassword).not.toHaveBeenCalled();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).post('/change-password')
      .send({ current_password: 'ClaveActual1', new_password: 'ClaveNueva99' });
    expect(res.status).toBe(401);
  });
});

// ─── Refresh ───────────────────────────────────────────────────────────────

describe('POST /refresh', () => {
  it('returns 200 with new accessToken when cookie is valid', async () => {
    repos.users.findById.mockResolvedValue({
      id: 1, nombre: 'Ana', email: 'ana@test.com', active: true,
      roles: [{ nombre: 'admin' }],
    });

    const token = refreshToken('1');
    const res = await request(app).post('/refresh').set('Cookie', `refreshToken=${token}`);

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeDefined();
  });

  it('returns 401 without refresh cookie', async () => {
    const res = await request(app).post('/refresh');
    expect(res.status).toBe(401);
  });

  it('returns 401 with invalid refresh token', async () => {
    const res = await request(app).post('/refresh').set('Cookie', 'refreshToken=invalid.token.here');
    expect(res.status).toBe(401);
  });
});

// ─── Forgot Password ───────────────────────────────────────────────────────

describe('POST /forgot-password', () => {
  it('returns 200 regardless of whether email exists (security)', async () => {
    repos.users.findByEmail.mockResolvedValue(null);
    const res = await request(app).post('/forgot-password').send({ email: 'any@test.com' });
    expect(res.status).toBe(200);
  });

  it('calls setPasswordReset when user exists', async () => {
    repos.users.findByEmail.mockResolvedValue({ id: 5, email: 'u@test.com' });
    repos.users.setPasswordReset.mockResolvedValue();

    await request(app).post('/forgot-password').send({ email: 'u@test.com' });
    expect(repos.users.setPasswordReset).toHaveBeenCalledWith(5, expect.any(String), expect.any(Date));
  });

  it('returns 400 with invalid email', async () => {
    const res = await request(app).post('/forgot-password').send({ email: 'notanemail' });
    expect(res.status).toBe(400);
  });
});

// ─── Reset Password ────────────────────────────────────────────────────────

describe('POST /reset-password', () => {
  it('returns 200 when token is valid', async () => {
    const mockDb = { query: jest.fn().mockResolvedValue({ rows: [{ id: 1 }] }) };
    dbClient.getDb.mockResolvedValue(mockDb);
    repos.users.updatePassword.mockResolvedValue({ id: 1 });

    const res = await request(app).post('/reset-password').send({ token: 'valid-token', password: 'newpass123' });

    expect(res.status).toBe(200);
  });

  it('returns 400 when token is invalid or expired', async () => {
    const mockDb = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    dbClient.getDb.mockResolvedValue(mockDb);

    const res = await request(app).post('/reset-password').send({ token: 'bad-token', password: 'newpass123' });

    expect(res.status).toBe(400);
  });

  it('returns 400 when password is too short', async () => {
    const res = await request(app).post('/reset-password').send({ token: 'tok', password: '123' });
    expect(res.status).toBe(400);
  });
});

// ─── Verify Email ──────────────────────────────────────────────────────────

describe('GET /verify-email', () => {
  it('returns 200 when token is valid', async () => {
    const mockDb = { query: jest.fn().mockResolvedValue({ rows: [{ id: 1 }] }) };
    dbClient.getDb.mockResolvedValue(mockDb);
    repos.users.setEmailVerified.mockResolvedValue();

    const res = await request(app).get('/verify-email?token=valid-token');

    expect(res.status).toBe(200);
  });

  it('returns 400 when token is missing', async () => {
    const res = await request(app).get('/verify-email');
    expect(res.status).toBe(400);
  });

  it('returns 400 when token is expired', async () => {
    const mockDb = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    dbClient.getDb.mockResolvedValue(mockDb);

    const res = await request(app).get('/verify-email?token=expired');
    expect(res.status).toBe(400);
  });
});

// ─── Límite de intentos en el login ────────────────────────────────────────

describe('POST /login: límite de intentos fallidos', () => {
  const guardado = process.env.NODE_ENV;
  const { reiniciarLimites } = require('../../src/middleware/rate-limit');
  beforeEach(() => { process.env.NODE_ENV = 'development'; reiniciarLimites(); });
  afterEach(() => { process.env.NODE_ENV = guardado; reiniciarLimites(); });

  it('tras 10 claves erróneas seguidas a la misma cuenta responde 429, aunque la clave ahora sea buena', async () => {
    const hash = await bcrypt.hash('secret123', 1);
    repos.users.findByEmail.mockResolvedValue({
      id: 1, email: 'ana@test.com', nombre: 'Ana', password_hash: hash, active: true, failed_login_attempts: 0, roles: [],
    });
    repos.users.incrementFailedAttempts.mockResolvedValue({ failed_login_attempts: 1 });

    for (let i = 0; i < 10; i += 1) {
      const r = await request(app).post('/login').send({ email: 'ana@test.com', password: 'mala-clave' });
      expect(r.status).toBe(401);
    }
    const bloqueado = await request(app).post('/login').send({ email: 'ana@test.com', password: 'secret123' });
    expect(bloqueado.status).toBe(429);
    expect(bloqueado.headers['retry-after']).toBeDefined();
  });

  it('otra cuenta desde la misma conexión no queda bloqueada', async () => {
    const hash = await bcrypt.hash('secret123', 1);
    repos.users.findByEmail.mockImplementation(async (email) => ({
      id: 1, email, nombre: 'X', password_hash: hash, active: true, failed_login_attempts: 0, roles: [],
    }));
    repos.users.incrementFailedAttempts.mockResolvedValue({ failed_login_attempts: 1 });
    for (let i = 0; i < 10; i += 1) await request(app).post('/login').send({ email: 'ana@test.com', password: 'mala' });
    expect((await request(app).post('/login').send({ email: 'ana@test.com', password: 'secret123' })).status).toBe(429);
    expect((await request(app).post('/login').send({ email: 'luis@test.com', password: 'mala' })).status).toBe(401);
  });

  it('recuperar contraseña: máximo 5 correos por hora a una misma dirección', async () => {
    repos.users.findByEmail.mockResolvedValue(null);
    for (let i = 0; i < 5; i += 1) {
      expect((await request(app).post('/forgot-password').send({ email: 'ana@test.com' })).status).toBe(200);
    }
    expect((await request(app).post('/forgot-password').send({ email: 'ana@test.com' })).status).toBe(429);
  });
});
