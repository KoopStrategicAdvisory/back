'use strict';
/**
 * Pruebas funcionales — Mi cuenta (datos propios y cambio de contraseña)
 *
 * Flujo cubierto:
 *   1. Iniciar sesión, ver mis datos
 *   2. Editar mi teléfono / cargo / tarjeta (y que el correo NO se pueda tocar)
 *   3. Cambiar la contraseña: la vieja deja de servir, la nueva sí
 *   4. Contraseña actual incorrecta → 400 y no cambia nada
 *   5. Un cliente solo edita su teléfono
 */

process.env.ACCESS_TOKEN_SECRET  = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.BCRYPT_SALT_ROUNDS   = '1';
process.env.NODE_ENV             = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, 'db-client'));
});

const request  = require('supertest');
const { getDb } = require('../../src/db/client');
const { makeApp, seedRoles, seedUser, assignRole } = require('./helpers');

let app;

const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });

beforeAll(async () => {
  const db = await getDb();
  const roles = await seedRoles(db);

  const abogada = await seedUser(db, { nombre: 'Abogada Cuenta', email: 'abogada.cuenta@koop.test', password: 'ClaveVieja1' });
  await assignRole(db, abogada.id, roles.lawyerRoleId);

  const cliente = await seedUser(db, { nombre: 'Cliente Cuenta', email: 'cliente.cuenta@koop.test', password: 'ClaveCliente1' });
  await assignRole(db, cliente.id, roles.clientRoleId);

  app = makeApp();
}, 30000);

describe('Mi cuenta', () => {
  test('editar mis datos: se guardan, y el correo no se puede cambiar', async () => {
    const { body: { accessToken } } = await login('abogada.cuenta@koop.test', 'ClaveVieja1');

    const res = await request(app).put('/api/auth/me').set('Authorization', `Bearer ${accessToken}`)
      .send({ telefono_principal: '300 555 1234', cargo: 'Asociada', numero_tarjeta_prof: 'TP-777', email: 'hack@koop.test' });
    expect(res.status).toBe(200);

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.body.telefono_principal).toBe('300 555 1234');
    expect(me.body.cargo).toBe('Asociada');
    expect(me.body.numero_tarjeta_prof).toBe('TP-777');
    expect(me.body.tarjeta_profesional).toBe(true);
    expect(me.body.email).toBe('abogada.cuenta@koop.test');
    expect(me.body.password_hash).toBeUndefined();
  });

  test('cambiar la contraseña: la vieja deja de servir y la nueva sí', async () => {
    const { body: { accessToken } } = await login('abogada.cuenta@koop.test', 'ClaveVieja1');

    const res = await request(app).post('/api/auth/change-password').set('Authorization', `Bearer ${accessToken}`)
      .send({ current_password: 'ClaveVieja1', new_password: 'ClaveNuevaSegura2' });
    expect(res.status).toBe(200);

    expect((await login('abogada.cuenta@koop.test', 'ClaveVieja1')).status).toBe(401);
    expect((await login('abogada.cuenta@koop.test', 'ClaveNuevaSegura2')).status).toBe(200);
  });

  test('con la contraseña actual equivocada → 400 y la contraseña no cambia', async () => {
    const { body: { accessToken } } = await login('abogada.cuenta@koop.test', 'ClaveNuevaSegura2');

    const res = await request(app).post('/api/auth/change-password').set('Authorization', `Bearer ${accessToken}`)
      .send({ current_password: 'NoEsEsta123', new_password: 'OtraClave12345' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/actual no es correcta/i);

    expect((await login('abogada.cuenta@koop.test', 'ClaveNuevaSegura2')).status).toBe(200);
  });

  test('un cliente solo puede editar su teléfono (cargo y tarjeta no se guardan)', async () => {
    const { body: { accessToken } } = await login('cliente.cuenta@koop.test', 'ClaveCliente1');

    await request(app).put('/api/auth/me').set('Authorization', `Bearer ${accessToken}`)
      .send({ telefono_principal: '311 000 9999', cargo: 'Socio', numero_tarjeta_prof: 'TP-1' });

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.body.telefono_principal).toBe('311 000 9999');
    expect(me.body.cargo).toBeNull();
    expect(me.body.numero_tarjeta_prof).toBeNull();
  });
});
