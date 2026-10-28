'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: { findById: jest.fn() },
  users: { getRoles: jest.fn() },
  tareas: {
    findAll:                 jest.fn(),
    count:                   jest.fn(),
    findById:                jest.fn(),
    create:                  jest.fn(),
    update:                  jest.fn(),
    softDelete:              jest.fn(),
    findMisTareas:           jest.fn(),
    findProximasVencer:      jest.fn(),
    findChecklist:           jest.fn(),
    findChecklistById:       jest.fn(),
    createChecklistItem:     jest.fn(),
    updateChecklistItem:     jest.fn(),
    softDeleteChecklistItem: jest.fn(),
  },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/tareas'));

const TAREA    = { id: 1, titulo: 'Revisar contrato', id_expediente: 5 };
const EXPEDIENTE_MOCK = { id: 5, id_usuario: 2 };
const CHECKLIST = { id: 10, descripcion: 'Verificar firma', id_tarea: 1, completado: false };

beforeEach(() => {
  // Por defecto la tarea existe y su expediente es del abogado 2; el checklist y el item también.
  repos.tareas.findById.mockResolvedValue(TAREA);
  repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
  repos.tareas.findChecklistById.mockResolvedValue(CHECKLIST);
});

describe('GET /tareas/mis-tareas', () => {
  it('returns 200 with tasks assigned to current user', async () => {
    repos.tareas.findMisTareas.mockResolvedValue([TAREA]);

    const res = await request(app).get('/mis-tareas').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(repos.tareas.findMisTareas).toHaveBeenCalledWith('1');
  });
});

describe('GET /tareas/proximas-vencer', () => {
  it('returns 200 with tasks expiring in next N days', async () => {
    repos.tareas.findProximasVencer.mockResolvedValue([TAREA]);

    const res = await request(app).get('/proximas-vencer?dias=5').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.tareas.findProximasVencer).toHaveBeenCalledWith(5);
  });

  it('defaults to 7 days when no param provided', async () => {
    repos.tareas.findProximasVencer.mockResolvedValue([]);

    await request(app).get('/proximas-vencer').set('Authorization', adminToken());

    expect(repos.tareas.findProximasVencer).toHaveBeenCalledWith(7);
  });
});

describe('GET /tareas', () => {
  it('returns 200 with filtered list', async () => {
    repos.tareas.findAll.mockResolvedValue([TAREA]);
    repos.tareas.count.mockResolvedValue(1);

    const res = await request(app)
      .get('/?id_expediente=5')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.tareas.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_expediente: 5 })
    );
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });
});

describe('GET /tareas/:id', () => {
  it('returns 200 when found', async () => {
    repos.tareas.findById.mockResolvedValue(TAREA);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.tareas.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /tareas', () => {
  it('returns 201 when tarea created', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.tareas.create.mockResolvedValue(TAREA);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ titulo: 'Revisar contrato', id_expediente: 5, id_estado_tarea: 1 });

    expect(res.status).toBe(201);
  });

  it('returns 400 when titulo is missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_expediente: 5 });

    expect(res.status).toBe(400);
  });

  it('returns 403 when client tries to create', async () => {
    const { clientToken } = require('../helpers');
    const res = await request(app)
      .post('/')
      .set('Authorization', clientToken())
      .send({ titulo: 'Test' });

    expect(res.status).toBe(403);
  });

  it('returns 400 when id_usuario_asignado is a cliente-only user', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.users.getRoles.mockResolvedValue([{ id: 1, nombre: 'cliente' }]);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ titulo: 'Revisar contrato', id_expediente: 5, id_estado_tarea: 1, id_usuario_asignado: 9 });

    expect(res.status).toBe(400);
    expect(repos.tareas.create).not.toHaveBeenCalled();
  });

  it('returns 201 when id_usuario_asignado tiene un rol de equipo', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.users.getRoles.mockResolvedValue([{ id: 2, nombre: 'abogado' }]);
    repos.tareas.create.mockResolvedValue(TAREA);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send({ titulo: 'Revisar contrato', id_expediente: 5, id_estado_tarea: 1, id_usuario_asignado: 2 });

    expect(res.status).toBe(201);
  });
});

describe('PUT /tareas/:id', () => {
  it('returns 200 on update', async () => {
    repos.tareas.findById.mockResolvedValue(TAREA);
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.tareas.update.mockResolvedValue({ ...TAREA, titulo: 'Updated' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ titulo: 'Updated' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.tareas.update.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });

  it('returns 400 when reassigning to a cliente-only user', async () => {
    repos.tareas.findById.mockResolvedValue(TAREA);
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.users.getRoles.mockResolvedValue([{ id: 1, nombre: 'cliente' }]);

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ id_usuario_asignado: 9 });

    expect(res.status).toBe(400);
    expect(repos.tareas.update).not.toHaveBeenCalled();
  });
});

describe('DELETE /tareas/:id', () => {
  it('returns 204 on success', async () => {
    repos.tareas.findById.mockResolvedValue(TAREA);
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE_MOCK);
    repos.tareas.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Checklist ──────────────────────────────────────────────────────────────

describe('GET /tareas/:id/checklist', () => {
  it('returns 200 with checklist items', async () => {
    repos.tareas.findChecklist.mockResolvedValue([CHECKLIST]);

    const res = await request(app).get('/1/checklist').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(repos.tareas.findChecklist).toHaveBeenCalledWith(1, { active: true });
  });
});

describe('POST /tareas/:id/checklist', () => {
  it('returns 201 when item created', async () => {
    repos.tareas.createChecklistItem.mockResolvedValue(CHECKLIST);

    const res = await request(app)
      .post('/1/checklist')
      .set('Authorization', adminToken())
      .send({ titulo: 'Verificar firma' });

    expect(res.status).toBe(201);
    expect(repos.tareas.createChecklistItem).toHaveBeenCalledWith(
      expect.objectContaining({ id_tarea: 1, titulo: 'Verificar firma' }), '1'
    );
  });

  it('returns 400 when titulo missing', async () => {
    const res = await request(app)
      .post('/1/checklist')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(400);
  });
});

describe('PUT /tareas/:id/checklist/:itemId', () => {
  it('returns 200 when item updated', async () => {
    repos.tareas.updateChecklistItem.mockResolvedValue({ ...CHECKLIST, completado: true });

    const res = await request(app)
      .put('/1/checklist/10')
      .set('Authorization', adminToken())
      .send({ completado: true });

    expect(res.status).toBe(200);
    expect(res.body.completado).toBe(true);
  });

  it('returns 404 when item not found', async () => {
    repos.tareas.updateChecklistItem.mockResolvedValue(null);

    const res = await request(app)
      .put('/1/checklist/99')
      .set('Authorization', adminToken())
      .send({ completado: true });

    expect(res.status).toBe(404);
  });
});

describe('DELETE /tareas/:id/checklist/:itemId', () => {
  it('returns 204 on success', async () => {
    repos.tareas.softDeleteChecklistItem.mockResolvedValue({ id: 10 });

    const res = await request(app)
      .delete('/1/checklist/10')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });
});

// ── Delegar: el socio le da una tarea a otro miembro del equipo ──────────────

describe('Delegar tareas: quien la recibe la ve y la avanza, sin ser dueño del expediente', () => {
  // Expediente 5 es del abogado 2 (lawyerToken). Quien recibe la tarea es el usuario 9.
  const ASIGNADO = 9;
  const asignadoToken = () => lawyerToken({ sub: String(ASIGNADO) });
  const TAREA_DELEGADA = { ...TAREA, id_usuario_asignado: ASIGNADO };

  beforeEach(() => {
    repos.tareas.findById.mockResolvedValue(TAREA_DELEGADA);
    repos.tareas.findAll.mockResolvedValue([]);
    repos.tareas.count.mockResolvedValue(0);
    repos.expedientes.findIdsByUsuario = jest.fn().mockResolvedValue([]);
  });

  it('en su lista entran las tareas de sus expedientes MÁS las que le asignaron', async () => {
    await request(app).get('/').set('Authorization', asignadoToken());
    expect(repos.tareas.findAll).toHaveBeenCalledWith(expect.objectContaining({
      alcance: { ids_expediente: [], id_usuario: ASIGNADO },
    }));
    // y el total se calcula con los mismos filtros
    expect(repos.tareas.count).toHaveBeenCalledWith(expect.objectContaining({
      alcance: { ids_expediente: [], id_usuario: ASIGNADO },
    }));
  });

  it('puede abrir el detalle de la tarea que le asignaron', async () => {
    expect((await request(app).get('/1').set('Authorization', asignadoToken())).status).toBe(200);
  });

  it('otro colega al que no se la asignaron → 404', async () => {
    const res = await request(app).get('/1').set('Authorization', lawyerToken({ sub: '77' }));
    expect(res.status).toBe(404);
  });

  it('puede cambiar el estado y dejar observaciones', async () => {
    repos.tareas.update.mockResolvedValue({ ...TAREA_DELEGADA, id_estado_tarea: 3 });
    const res = await request(app).put('/1').set('Authorization', asignadoToken())
      .send({ id_estado_tarea: 3, observaciones: 'Listo' });
    expect(res.status).toBe(200);
    expect(repos.tareas.update).toHaveBeenCalled();
  });

  it('pero no puede cambiar la fecha, el título ni reasignarla → 403', async () => {
    for (const cambio of [{ fecha_limite: '2030-01-01' }, { titulo: 'x' }, { id_usuario_asignado: 4 }]) {
      const res = await request(app).put('/1').set('Authorization', asignadoToken()).send(cambio);
      expect(res.status).toBe(403);
    }
    expect(repos.tareas.update).not.toHaveBeenCalled();
  });

  it('el abogado responsable del expediente sí puede cambiar todo', async () => {
    repos.tareas.update.mockResolvedValue(TAREA_DELEGADA);
    repos.users.getRoles.mockResolvedValue([{ id: 3, nombre: 'abogado' }]);
    const res = await request(app).put('/1').set('Authorization', lawyerToken()).send({ titulo: 'Nuevo' });
    expect(res.status).toBe(200);
  });

  it('un colega sin relación con la tarea no la puede modificar → 404', async () => {
    const res = await request(app).put('/1').set('Authorization', lawyerToken({ sub: '77' })).send({ id_estado_tarea: 3 });
    expect(res.status).toBe(404);
    expect(repos.tareas.update).not.toHaveBeenCalled();
  });

  // Regla vigente (oct 2026): solo el administrador elimina tareas.
  it('el asignado no puede borrar la tarea (solo el administrador) → 403', async () => {
    const res = await request(app).delete('/1').set('Authorization', asignadoToken());
    expect(res.status).toBe(403);
    expect(repos.tareas.softDelete).not.toHaveBeenCalled();
  });

  it('ni siquiera el abogado responsable del expediente puede borrarla → 403', async () => {
    const res = await request(app).delete('/1').set('Authorization', lawyerToken());
    expect(res.status).toBe(403);
    expect(repos.tareas.softDelete).not.toHaveBeenCalled();
  });

  it('el asignado marca items del checklist', async () => {
    repos.tareas.updateChecklistItem.mockResolvedValue({ ...CHECKLIST, completado: true });
    const res = await request(app).put('/1/checklist/10').set('Authorization', asignadoToken()).send({ completado: true });
    expect(res.status).toBe(200);
  });
});

describe('Checklist: el equipo también queda acotado a lo suyo (antes no se comprobaba nada)', () => {
  it('un abogado sin relación con la tarea no lee su checklist → 404', async () => {
    const res = await request(app).get('/1/checklist').set('Authorization', lawyerToken({ sub: '77' }));
    expect(res.status).toBe(404);
    expect(repos.tareas.findChecklist).not.toHaveBeenCalled();
  });

  it('ni agrega, ni edita, ni borra items → 404', async () => {
    const otro = lawyerToken({ sub: '77' });
    expect((await request(app).post('/1/checklist').set('Authorization', otro).send({ titulo: 'x' })).status).toBe(404);
    expect((await request(app).put('/1/checklist/10').set('Authorization', otro).send({ completado: true })).status).toBe(404);
    expect((await request(app).delete('/1/checklist/10').set('Authorization', otro)).status).toBe(404);
    expect(repos.tareas.createChecklistItem).not.toHaveBeenCalled();
    expect(repos.tareas.updateChecklistItem).not.toHaveBeenCalled();
    expect(repos.tareas.softDeleteChecklistItem).not.toHaveBeenCalled();
  });

  it('una tarea que no existe → 404', async () => {
    repos.tareas.findById.mockResolvedValue(null);
    expect((await request(app).get('/99/checklist').set('Authorization', lawyerToken())).status).toBe(404);
    expect((await request(app).post('/99/checklist').set('Authorization', lawyerToken()).send({ titulo: 'x' })).status).toBe(404);
  });
});
