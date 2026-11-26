'use strict';

process.env.GOOGLE_CLIENT_ID = 'google-id';
process.env.GOOGLE_CLIENT_SECRET = 'google-secret';
process.env.MICROSOFT_CLIENT_ID = 'ms-id';
process.env.MICROSOFT_CLIENT_SECRET = 'ms-secret';
process.env.FRONTEND_URL = 'http://front.test';

jest.mock('axios');
jest.mock('../../src/repositories', () => ({
  users: {
    findById: jest.fn(), findByEmail: jest.fn(), create: jest.fn(), addRole: jest.fn(),
    resetFailedAttempts: jest.fn(), updateLastLogin: jest.fn(),
  },
  identidades: {
    findByProveedor: jest.fn(), findByUsuario: jest.fn(), vincular: jest.fn(),
    marcarUso: jest.fn(), desvincular: jest.fn(),
  },
  catalogos: { roles: { findAll: jest.fn() } },
  clientes: {},
}));
jest.mock('../../src/db/client', () => ({ getDb: jest.fn(), withUser: jest.fn() }));

const request = require('supertest');
const axios   = require('axios');
const jwt     = require('jsonwebtoken');
const { makeApp, clientToken } = require('../helpers');
const repos   = require('../../src/repositories');

const app = makeApp(require('../../src/features/auth'));
const MS_PERSONAL = '9188040d-6c67-4c5b-b112-36a304b66dad';

// Hace el viaje de ida: devuelve la cookie de estado y los valores que el
// "proveedor" tendra que devolver.
async function ida(proveedor = 'google', query = '') {
  const res = await request(app).get(`/oauth/${proveedor}${query}`);
  expect(res.status).toBe(302);
  const destino = new URL(res.headers.location);
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('koop_oauth='));
  return {
    destino,
    cookie: cookie.split(';')[0],
    state: destino.searchParams.get('state'),
    nonce: destino.searchParams.get('nonce'),
  };
}

function idToken(claims) {
  return jwt.sign({ exp: Math.floor(Date.now() / 1000) + 300, ...claims }, 'lo-firma-el-proveedor');
}

function proveedorResponde(claims) {
  axios.post.mockResolvedValue({ data: { id_token: idToken(claims) } });
}

const vuelta = (proveedor, { cookie, state }, extra = '') =>
  request(app).get(`/oauth/${proveedor}/callback?code=abc&state=${state}${extra}`).set('Cookie', cookie);

const resultado = (res) => Object.fromEntries(new URL(res.headers.location).searchParams);

const googleClaims = (nonce, extra = {}) => ({
  iss: 'https://accounts.google.com', aud: 'google-id', sub: 'g-123', nonce,
  email: 'ana@gmail.com', email_verified: true, name: 'Ana Pérez', ...extra,
});

describe('GET /oauth/proveedores', () => {
  it('lista solo los proveedores configurados', async () => {
    const res = await request(app).get('/oauth/proveedores');
    expect(res.body.proveedores.map((p) => p.id)).toEqual(['google', 'microsoft']);
  });
});

describe('GET /oauth/:proveedor', () => {
  it('redirige a Google con PKCE, state y nonce', async () => {
    const { destino, state, nonce } = await ida('google');
    expect(destino.origin + destino.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(destino.searchParams.get('code_challenge_method')).toBe('S256');
    expect(destino.searchParams.get('redirect_uri')).toBe('http://front.test/api/auth/oauth/google/callback');
    expect(state).toBeTruthy();
    expect(nonce).toBeTruthy();
  });

  it('proveedor desconocido vuelve al login con error', async () => {
    const res = await request(app).get('/oauth/facebook');
    expect(res.headers.location).toBe('http://front.test/login?oauth_error=proveedor_no_disponible');
  });
});

describe('GET /oauth/:proveedor/callback', () => {
  it('cuenta ya vinculada: entra y deja la cookie de sesion', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue({ id: 9, id_usuario: 5 });
    repos.users.findById.mockResolvedValue({ id: 5, active: true });

    const res = await vuelta('google', v);
    expect(res.headers.location).toBe('http://front.test/dashboard?oauth=ok');
    expect(res.headers['set-cookie'].some((c) => c.startsWith('refreshToken='))).toBe(true);
    expect(repos.users.updateLastLogin).toHaveBeenCalledWith(5);
  });

  it('correo verificado de un usuario existente: lo vincula y entra', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue(null);
    repos.users.findByEmail.mockResolvedValue({ id: 7, active: true });
    repos.identidades.vincular.mockResolvedValue({ id: 1 });

    const res = await vuelta('google', v);
    expect(resultado(res)).toEqual({ oauth: 'ok' });
    expect(repos.identidades.vincular).toHaveBeenCalledWith(7, expect.objectContaining({ proveedor: 'google', sujeto: 'g-123' }));
  });

  it('correo NO verificado: no se vincula a nadie', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce, { email_verified: false }));
    repos.identidades.findByProveedor.mockResolvedValue(null);

    const res = await vuelta('google', v);
    expect(resultado(res)).toEqual({ oauth_error: 'correo_no_verificado' });
    expect(repos.users.findByEmail).not.toHaveBeenCalled();
    expect(res.headers['set-cookie'].some((c) => c.startsWith('refreshToken='))).toBe(false);
  });

  it('persona nueva: queda pendiente, sin activar y con rol cliente', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue(null);
    repos.users.findByEmail.mockResolvedValue(null);
    repos.users.create.mockResolvedValue({ id: 11 });
    repos.catalogos.roles.findAll.mockResolvedValue([{ id: 3, nombre: 'cliente' }]);

    const res = await vuelta('google', v);
    expect(resultado(res)).toEqual({ oauth: 'pendiente' });
    expect(repos.users.create).toHaveBeenCalledWith(expect.objectContaining({ email: 'ana@gmail.com', active: false }), null);
    expect(repos.users.addRole).toHaveBeenCalledWith(11, 3, null);
    expect(res.headers['set-cookie'].some((c) => c.startsWith('refreshToken='))).toBe(false);
  });

  it('cuenta desactivada no entra', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue({ id: 9, id_usuario: 5 });
    repos.users.findById.mockResolvedValue({ id: 5, active: false });

    expect(resultado(await vuelta('google', v))).toEqual({ oauth_error: 'cuenta_inactiva' });
  });

  it('state distinto al de la cookie se rechaza (CSRF)', async () => {
    const v = await ida('google');
    const res = await vuelta('google', { ...v, state: 'otro' });
    expect(resultado(res)).toEqual({ oauth_error: 'sesion_vencida' });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('sin cookie de estado se rechaza', async () => {
    const res = await request(app).get('/oauth/google/callback?code=abc&state=x');
    expect(resultado(res)).toEqual({ oauth_error: 'sesion_vencida' });
  });

  it('nonce distinto se rechaza (token repetido)', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims('otro-nonce'));
    expect(resultado(await vuelta('google', v))).toEqual({ oauth_error: 'token_invalido' });
  });

  it('token emitido para otra aplicacion se rechaza', async () => {
    const v = await ida('google');
    proveedorResponde(googleClaims(v.nonce, { aud: 'otra-app' }));
    expect(resultado(await vuelta('google', v))).toEqual({ oauth_error: 'token_invalido' });
  });

  it('la persona cancela en Google', async () => {
    const v = await ida('google');
    expect(resultado(await vuelta('google', v, '&error=access_denied'))).toEqual({ oauth_error: 'cancelado' });
  });

  it('Microsoft cuenta personal: el correo cuenta como verificado', async () => {
    const v = await ida('microsoft');
    proveedorResponde({
      iss: `https://login.microsoftonline.com/${MS_PERSONAL}/v2.0`, tid: MS_PERSONAL,
      aud: 'ms-id', sub: 'm-1', nonce: v.nonce, email: 'Ana@Outlook.com', name: 'Ana',
    });
    repos.identidades.findByProveedor.mockResolvedValue(null);
    repos.users.findByEmail.mockResolvedValue({ id: 7, active: true });
    repos.identidades.vincular.mockResolvedValue({ id: 1 });

    expect(resultado(await vuelta('microsoft', v))).toEqual({ oauth: 'ok' });
    expect(repos.users.findByEmail).toHaveBeenCalledWith('ana@outlook.com');
  });

  it('Microsoft cuenta de empresa sin dominio verificado: no confia en el correo', async () => {
    const v = await ida('microsoft');
    proveedorResponde({
      iss: 'https://login.microsoftonline.com/tenant-x/v2.0', tid: 'tenant-x',
      aud: 'ms-id', sub: 'm-2', nonce: v.nonce, email: 'gerente@empresa.com',
    });
    repos.identidades.findByProveedor.mockResolvedValue(null);

    expect(resultado(await vuelta('microsoft', v))).toEqual({ oauth_error: 'correo_no_verificado' });
    expect(repos.users.findByEmail).not.toHaveBeenCalled();
  });
});

describe('Vincular desde una sesion abierta', () => {
  it('pide el enlace, va a Google y vincula la cuenta al usuario de la sesion', async () => {
    const pedido = await request(app).post('/oauth/google/vincular')
      .set('Authorization', clientToken({ sub: '42' })).send({ volver: '/mi-cuenta' });
    expect(pedido.status).toBe(200);

    const v = await ida('google', pedido.body.url.replace('/auth/oauth/google', ''));
    proveedorResponde(googleClaims(v.nonce, { email: 'otro-correo@gmail.com' }));
    repos.identidades.findByProveedor.mockResolvedValue(null);
    repos.identidades.vincular.mockResolvedValue({ id: 1 });

    const res = await vuelta('google', v);
    expect(res.headers.location).toBe('http://front.test/mi-cuenta?oauth=vinculada');
    expect(repos.identidades.vincular).toHaveBeenCalledWith('42', expect.objectContaining({ sujeto: 'g-123' }));
  });

  it('no deja vincular una cuenta de Google que ya es de otra persona', async () => {
    const pedido = await request(app).post('/oauth/google/vincular').set('Authorization', clientToken({ sub: '42' }));
    const v = await ida('google', pedido.body.url.replace('/auth/oauth/google', ''));
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue({ id: 9, id_usuario: 5 });

    expect(resultado(await vuelta('google', v))).toEqual({ oauth_error: 'cuenta_de_otra_persona' });
  });

  it('no acepta volver a un sitio externo', async () => {
    const pedido = await request(app).post('/oauth/google/vincular')
      .set('Authorization', clientToken({ sub: '42' })).send({ volver: '//malo.com' });
    const v = await ida('google', pedido.body.url.replace('/auth/oauth/google', ''));
    proveedorResponde(googleClaims(v.nonce));
    repos.identidades.findByProveedor.mockResolvedValue(null);
    repos.identidades.vincular.mockResolvedValue({ id: 1 });

    expect((await vuelta('google', v)).headers.location).toBe('http://front.test/?oauth=vinculada');
  });
});
