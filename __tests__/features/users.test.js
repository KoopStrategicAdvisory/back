'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';
process.env.BCRYPT_SALT_ROUNDS  = '1';

jest.mock('../../src/repositories', () => ({
  users: {
    findAll:    jest.fn(),
    findEquipo: jest.fn(),
    findById:   jest.fn(),
    findByEmail: jest.fn(),
    create:     jest.fn(),
    update:     jest.fn(),
    softDelete: jest.fn(),
    addRole:    jest.fn(),
    removeRole: jest.fn(),
  },
  catalogos: { roles: { findById: jest.fn() } },
  planes: { esUsuarioInterno: jest.fn() },
}));

// El tope de usuarios del plan consulta la base: aquí se simula.
jest.mock('../../src/services/consumoPlan', () => ({
  assertCupoUsuarioInterno: jest.fn(),
}));
const consumoPlan = require('../../src/services/consumoPlan');

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/users'));

const USER = {
  id: 2, nombre: 'Luis López', email: 'luis@test.com', active: true,
  roles: [{ id: 1, nombre: 'lawyer' }],
};

describe('GET /users', () => {
  it('returns 200 with list when admin', async () => {
    repos.users.findAll.mockResolvedValue([USER]);

    const res = await request(app).get('/').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('returns 403 when non-admin requests', async () => {
    const res = await request(app).get('/').set('Authorization', lawyerToken());
    expect(res.status).toBe(403);
  });
});

describe('GET /users/:id', () => {
  it('returns 200 for own profile', async () => {
    repos.users.findById.mockResolvedValue(USER);

    // Token for user id '2', requesting /2
    const { adminToken: _, ...helpers } = require('../helpers');
    const jwt = require('jsonwebtoken');
    const selfToken = 'Bearer ' + jwt.sign(
      { sub: '2', roles: ['lawyer'], email: 'luis@test.com' }, 'test-access-secret'
    );

    const res = await request(app).get('/2').set('Authorization', selfToken);

    expect(res.status).toBe(200);
    expect(res.body.password_hash).toBeUndefined();
  });

  it('returns 200 when admin requests any profile', async () => {
    repos.users.findById.mockResolvedValue(USER);

    const res = await request(app).get('/2').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 403 when lawyer requests another user profile', async () => {
    const jwt = require('jsonwebtoken');
    const differentUserToken = 'Bearer ' + jwt.sign(
      { sub: '5', roles: ['lawyer'], email: 'other@test.com' }, 'test-access-secret'
    );

    const res = await request(app).get('/2').set('Authorization', differentUserToken);
    expect(res.status).toBe(403);
  });

  it('returns 404 when user not found', async () => {
    repos.users.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /users', () => {
  it('returns 201 when admin creates user', async () => {
    repos.users.findByEmail.mockResolvedValue(null);
    repos.users.create.mockResolvedValue(USER);

    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ nombre: 'Luis López', email: 'luis@test.com', password: 'password123' });

    expect(res.status).toBe(201);
    expect(repos.users.create).toHaveBeenCalledTimes(1);
  });

  it('returns 409 when email already exists', async () => {
    repos.users.findByEmail.mockResolvedValue(USER);

    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ nombre: 'Luis', email: 'luis@test.com', password: 'password123' });

    expect(res.status).toBe(409);
    expect(repos.users.create).not.toHaveBeenCalled();
  });

  it('returns 400 when required fields missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ nombre: 'Luis' });

    expect(res.status).toBe(400);
  });

  it('returns 403 when non-admin tries to create', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ nombre: 'X', email: 'x@x.com', password: 'pass1234' });

    expect(res.status).toBe(403);
  });
});

describe('PUT /users/:id', () => {
  it('returns 200 on successful update', async () => {
    repos.users.update.mockResolvedValue({ ...USER, nombre: 'Luis Updated' });

    const res = await request(app)
      .put('/2')
      .set('Authorization', adminToken())
      .send({ nombre: 'Luis Updated' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when user not found', async () => {
    repos.users.update.mockResolvedValue(null);

    const res = await request(app)
      .put('/99')
      .set('Authorization', adminToken())
      .send({ nombre: 'X' });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /users/:id', () => {
  it('returns 204 on successful soft delete', async () => {
    repos.users.softDelete.mockResolvedValue({ id: 2 });

    const res = await request(app)
      .delete('/2')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });
});

describe('POST /users/:id/roles', () => {
  beforeEach(() => {
    repos.catalogos.roles.findById.mockImplementation(async (id) => (
      { 1: { id: 1, nombre: 'cliente', active: true }, 3: { id: 3, nombre: 'abogado', active: true },
        10: { id: 10, nombre: 'super_admin', active: true }, 11: { id: 11, nombre: 'emprendedor', active: false } }[id] ?? null
    ));
  });

  it('returns 201 when role added', async () => {
    repos.users.addRole.mockResolvedValue({ id_usuario: 2, id_rol: 1 });

    const res = await request(app)
      .post('/2/roles')
      .set('Authorization', adminToken())
      .send({ id_rol: 1 });

    expect(res.status).toBe(201);
  });

  it('returns 400 when id_rol is missing', async () => {
    const res = await request(app)
      .post('/2/roles')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(400);
  });

  it('returns 403 when trying to add a role to yourself', async () => {
    const res = await request(app)
      .post('/1/roles')
      .set('Authorization', adminToken())
      .send({ id_rol: 1 });

    expect(res.status).toBe(403);
    expect(repos.users.addRole).not.toHaveBeenCalled();
  });
});

describe('DELETE /users/:id/roles/:rolId', () => {
  it('returns 204 when role removed', async () => {
    repos.users.removeRole.mockResolvedValue({ id_usuario: 2, id_rol: 1 });

    const res = await request(app)
      .delete('/2/roles/1')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });

  it('returns 404 when role not assigned', async () => {
    repos.users.removeRole.mockResolvedValue(null);

    const res = await request(app)
      .delete('/2/roles/99')
      .set('Authorization', adminToken());

    expect(res.status).toBe(404);
  });

  it('returns 403 when trying to remove your own role', async () => {
    const res = await request(app)
      .delete('/1/roles/1')
      .set('Authorization', adminToken());

    expect(res.status).toBe(403);
    expect(repos.users.removeRole).not.toHaveBeenCalled();
  });
});

describe('POST /users/:id/roles: reglas del rol', () => {
  beforeEach(() => {
    repos.catalogos.roles.findById.mockImplementation(async (id) => (
      { 3: { id: 3, nombre: 'abogado', active: true }, 10: { id: 10, nombre: 'super_admin', active: true },
        11: { id: 11, nombre: 'emprendedor', active: false } }[id] ?? null
    ));
    repos.users.addRole.mockResolvedValue({ id_usuario: 2, id_rol: 3 });
    repos.planes.esUsuarioInterno.mockResolvedValue(false);
    consumoPlan.assertCupoUsuarioInterno.mockResolvedValue(undefined);
  });

  it('si el plan ya no tiene cupo, no se suma una persona más al equipo → 409', async () => {
    const AppError = require('../../src/errors/AppError');
    consumoPlan.assertCupoUsuarioInterno.mockRejectedValue(new AppError(409, 'El plan permite hasta 1 usuario(s).'));
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 3 });
    expect(res.status).toBe(409);
    expect(repos.users.addRole).not.toHaveBeenCalled();
  });

  it('a quien ya es del equipo se le puede sumar otro rol sin gastar cupo', async () => {
    repos.planes.esUsuarioInterno.mockResolvedValue(true);
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 3 });
    expect(res.status).toBe(201);
    expect(consumoPlan.assertCupoUsuarioInterno).not.toHaveBeenCalled();
  });

  it('un rol desactivado (emprendedor) no se puede asignar → 400', async () => {
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 11 });
    expect(res.status).toBe(400);
    expect(repos.users.addRole).not.toHaveBeenCalled();
  });

  it('un rol que no existe → 404', async () => {
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 99 });
    expect(res.status).toBe(404);
  });

  it('un admin normal NO puede nombrar super_admin → 403', async () => {
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 10 });
    expect(res.status).toBe(403);
    expect(repos.users.addRole).not.toHaveBeenCalled();
  });

  it('un super_admin sí puede nombrar a otro super_admin', async () => {
    const res = await request(app).post('/2/roles').set('Authorization', adminToken({ roles: ['super_admin'] })).send({ id_rol: 10 });
    expect(res.status).toBe(201);
  });

  it('un admin asigna un rol normal', async () => {
    const res = await request(app).post('/2/roles').set('Authorization', adminToken()).send({ id_rol: 3 });
    expect(res.status).toBe(201);
  });
});

describe('GET /users: activos, desactivados y tope', () => {
  it('por defecto solo activos, con 50 como tope de página', async () => {
    repos.users.findAll.mockResolvedValue([]);
    await request(app).get('/').set('Authorization', adminToken());
    expect(repos.users.findAll).toHaveBeenCalledWith({ active: true, limit: 50, offset: 0 });
  });

  it('active=todos trae activos e inactivos (pantalla de administrar usuarios)', async () => {
    repos.users.findAll.mockResolvedValue([]);
    await request(app).get('/?active=todos&limit=1000').set('Authorization', adminToken());
    expect(repos.users.findAll).toHaveBeenCalledWith({ active: null, limit: 1000, offset: 0 });
  });

  it('active=false trae solo los desactivados', async () => {
    repos.users.findAll.mockResolvedValue([]);
    await request(app).get('/?active=false').set('Authorization', adminToken());
    expect(repos.users.findAll).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
  });

  it('un limit absurdo o no numérico se acota', async () => {
    repos.users.findAll.mockResolvedValue([]);
    await request(app).get('/?limit=999999').set('Authorization', adminToken());
    await request(app).get('/?limit=abc&offset=-5').set('Authorization', adminToken());
    expect(repos.users.findAll).toHaveBeenNthCalledWith(1, expect.objectContaining({ limit: 1000 }));
    expect(repos.users.findAll).toHaveBeenNthCalledWith(2, expect.objectContaining({ limit: 50, offset: 0 }));
  });
});

describe('GET /users/equipo (para elegir a quién asignar una tarea)', () => {
  it('un abogado (no admin) sí puede pedirlo', async () => {
    repos.users.findEquipo.mockResolvedValue([{ id: 2, nombre: 'Luis', roles: [{ nombre: 'abogado' }] }]);
    const res = await request(app).get('/equipo').set('Authorization', lawyerToken());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    // pide solo los roles de equipo, nunca el de cliente
    const rolesPedidos = repos.users.findEquipo.mock.calls[0][0];
    expect(rolesPedidos).toContain('abogado');
    expect(rolesPedidos).not.toContain('cliente');
  });

  it('un cliente del portal no puede → 403', async () => {
    const res = await request(app).get('/equipo').set('Authorization', clientToken());
    expect(res.status).toBe(403);
    expect(repos.users.findEquipo).not.toHaveBeenCalled();
  });

  it('sin sesión → 401', async () => {
    expect((await request(app).get('/equipo')).status).toBe(401);
  });

  it('no se confunde con el detalle de un usuario (/:id)', async () => {
    repos.users.findEquipo.mockResolvedValue([]);
    await request(app).get('/equipo').set('Authorization', lawyerToken());
    expect(repos.users.findById).not.toHaveBeenCalled();
  });
});
