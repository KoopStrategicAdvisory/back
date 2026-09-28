'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: {
    findAll:         jest.fn(),
    count:           jest.fn(),
    findById:        jest.fn(),
    create:          jest.fn(),
    update:          jest.fn(),
    softDelete:      jest.fn(),
    findEtapas:      jest.fn(),
    createEtapa:     jest.fn(),
    updateEtapa:     jest.fn(),
    softDeleteEtapa: jest.fn(),
    findEtapaById:   jest.fn(),
    generateEtapasFromPlantilla: jest.fn(),
  },
  radicadosPublicos: {
    findById:   jest.fn(),
    softDelete: jest.fn(),
  },
  users: { findById: jest.fn() },
}));

// Borrar un expediente también limpia sus documentos en S3; aquí no se toca S3.
jest.mock('../../src/services/s3', () => ({
  deletePrefix: jest.fn().mockResolvedValue({ deleted: 0 }),
  documentoPrefix: (n) => `documentos/${n}`,
  renamePrefix: jest.fn(),
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/expedientes'));

const EXPEDIENTE = { id: 1, numero_de_expediente: 'EXP-001', active: true };
const ETAPA      = { id: 10, id_expediente: 1, nombre: 'Demanda', active: true };

beforeEach(() => {
  repos.expedientes.findEtapaById.mockResolvedValue(ETAPA);
});

describe('GET /expedientes', () => {
  it('returns 200 with paginated data', async () => {
    repos.expedientes.findAll.mockResolvedValue([EXPEDIENTE]);
    repos.expedientes.count.mockResolvedValue(1);

    const res = await request(app).get('/').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.total).toBe(1);
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });

  it('passes filters to repository', async () => {
    repos.expedientes.findAll.mockResolvedValue([]);
    repos.expedientes.count.mockResolvedValue(0);

    await request(app)
      .get('/?id_cliente=5&id_estado_proceso=2&search=exp')
      .set('Authorization', adminToken());

    expect(repos.expedientes.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_cliente: 5, id_estado_proceso: 2, search: 'exp' })
    );
  });
});

describe('GET /expedientes/:id', () => {
  it('returns 200 when found', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body.numero_de_expediente).toBe('EXP-001');
  });

  it('returns 404 when not found', async () => {
    repos.expedientes.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

// Campos obligatorios al crear: número, materia (combo), contraparte y correo del juzgado.
const NUEVO_EXPEDIENTE = {
  numero_de_expediente: 'EXP-001',
  id_tipo_proc_subtipo_proc_tipo_pre: 1,
  contraparte: 'Empresa Demandada S.A.S.',
  correo_juzgado: 'juzgado@rama.gov.co',
};

describe('POST /expedientes', () => {
  it('returns 201 when lawyer creates expediente', async () => {
    repos.expedientes.create.mockResolvedValue(EXPEDIENTE);

    const res = await request(app)
      .post('/')
      .set('Authorization', lawyerToken())
      .send(NUEVO_EXPEDIENTE);

    expect(res.status).toBe(201);
    expect(repos.expedientes.generateEtapasFromPlantilla).toHaveBeenCalledWith(EXPEDIENTE.id, '2');
  });

  it.each([
    ['contraparte', { contraparte: '' }],
    ['correo_juzgado', { correo_juzgado: '' }],
    ['correo_juzgado con formato inválido', { correo_juzgado: 'no-es-un-correo' }],
    ['materia (id_tipo_proc_subtipo_proc_tipo_pre)', { id_tipo_proc_subtipo_proc_tipo_pre: undefined }],
  ])('returns 400 when %s is missing or invalid', async (_campo, cambio) => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ ...NUEVO_EXPEDIENTE, ...cambio });

    expect(res.status).toBe(400);
    expect(repos.expedientes.create).not.toHaveBeenCalled();
  });

  it('returns 400 when numero_de_expediente is missing', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', adminToken())
      .send({ id_cliente: 1 });

    expect(res.status).toBe(400);
  });

  it('returns 403 when client role tries to create', async () => {
    const res = await request(app)
      .post('/')
      .set('Authorization', clientToken())
      .send({ numero_de_expediente: 'EXP-001' });

    expect(res.status).toBe(403);
  });
});

describe('PUT /expedientes/:id', () => {
  it('returns 200 on successful update', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.update.mockResolvedValue({ ...EXPEDIENTE, numero_de_expediente: 'EXP-002' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ numero_de_expediente: 'EXP-002' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.expedientes.update.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /expedientes/:id', () => {
  it('returns 204 on success', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });

  it('returns 404 when not found', async () => {
    repos.expedientes.findById.mockResolvedValue(null);
    repos.expedientes.softDelete.mockResolvedValue(null);

    const res = await request(app).delete('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

// ── Etapas ─────────────────────────────────────────────────────────────────

describe('GET /expedientes/:id/etapas', () => {
  it('returns 200 with etapas list', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.findEtapas.mockResolvedValue([ETAPA]);

    const res = await request(app).get('/1/etapas').set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(repos.expedientes.findEtapas).toHaveBeenCalledWith(1, { active: true });
  });
});

describe('POST /expedientes/:id/etapas', () => {
  it('returns 201 when etapa created', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.createEtapa.mockResolvedValue(ETAPA);

    const res = await request(app)
      .post('/1/etapas')
      .set('Authorization', adminToken())
      .send({ id_etapa: 1, orden: 1, id_estado_etapa: 1 });

    expect(res.status).toBe(201);
    expect(repos.expedientes.createEtapa).toHaveBeenCalledWith(
      1, expect.objectContaining({ id_etapa: 1, orden: 1 }), '1'
    );
  });
});

describe('PUT /expedientes/:id/etapas/:etapaId', () => {
  it('returns 200 when etapa updated', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.findEtapaById.mockResolvedValue(ETAPA);
    repos.expedientes.updateEtapa.mockResolvedValue(ETAPA);

    const res = await request(app)
      .put('/1/etapas/10')
      .set('Authorization', adminToken())
      .send({ id_estado_etapa: 2 });

    expect(res.status).toBe(200);
  });

  it('returns 404 when etapa not found', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.findEtapaById.mockResolvedValue(null);
    repos.expedientes.updateEtapa.mockResolvedValue(null);

    const res = await request(app)
      .put('/1/etapas/99')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(404);
  });
});

describe('DELETE /expedientes/:id/etapas/:etapaId', () => {
  it('returns 204 on success', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.expedientes.softDeleteEtapa.mockResolvedValue({ id: 10 });

    const res = await request(app)
      .delete('/1/etapas/10')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });
});

// ── Etapas y radicados de un expediente ajeno ────────────────────────────────

describe('Etapas: el id de la etapa tiene que ser del expediente de la URL', () => {
  const OTRO_EXPEDIENTE = { id: 2, id_usuario: 99, numero_de_expediente: 'EXP-002' };
  const MI_EXPEDIENTE = { id: 1, id_usuario: 2, numero_de_expediente: 'EXP-001' };

  beforeEach(() => {
    repos.expedientes.findById.mockImplementation(async (id) => (Number(id) === 1 ? MI_EXPEDIENTE : OTRO_EXPEDIENTE));
    // La etapa 50 es del expediente 2 (ajeno).
    repos.expedientes.findEtapaById.mockResolvedValue({ id: 50, id_expediente: 2 });
  });

  it('borrar la etapa de otro expediente poniendo mi expediente en la URL → 404', async () => {
    const res = await request(app).delete('/1/etapas/50').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.expedientes.softDeleteEtapa).not.toHaveBeenCalled();
  });

  it('editar la etapa de otro expediente poniendo mi expediente en la URL → 404', async () => {
    const res = await request(app).put('/1/etapas/50').set('Authorization', lawyerToken()).send({ observaciones: 'x' });
    expect(res.status).toBe(404);
    expect(repos.expedientes.updateEtapa).not.toHaveBeenCalled();
  });

  it('borrar una etapa poniendo directamente el expediente ajeno → 404', async () => {
    const res = await request(app).delete('/2/etapas/50').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.expedientes.softDeleteEtapa).not.toHaveBeenCalled();
  });

  it('borrar un radicado publico de otro expediente → 404', async () => {
    repos.radicadosPublicos.findById.mockResolvedValue({ id: 70, id_expediente: 2 });
    const res = await request(app).delete('/1/radicados-publicos/70').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.radicadosPublicos.softDelete).not.toHaveBeenCalled();
  });

  it('borrar un radicado publico del expediente ajeno directamente → 404', async () => {
    const res = await request(app).delete('/2/radicados-publicos/70').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.radicadosPublicos.softDelete).not.toHaveBeenCalled();
  });

  it('borrar un radicado de mi propio expediente sí funciona', async () => {
    repos.radicadosPublicos.findById.mockResolvedValue({ id: 71, id_expediente: 1 });
    repos.radicadosPublicos.softDelete.mockResolvedValue({ id: 71 });
    const res = await request(app).delete('/1/radicados-publicos/71').set('Authorization', lawyerToken());
    expect(res.status).toBe(204);
  });
});

describe('Etapas: el cliente no ve lo interno', () => {
  it('ve nombre, estado y orden, pero no notas ni fechas de trabajo', async () => {
    repos.expedientes.findById.mockResolvedValue({ id: 1, id_cliente: 7, id_usuario: 2 });
    repos.expedientes.findEtapas.mockResolvedValue([{
      id: 10, id_expediente: 1, orden: 1, nombre_etapa: 'Demanda', nombre_estado_etapa: 'En curso',
      observaciones: 'estrategia: presionar', fecha_vencimiento: '2026-09-01',
      id_usuario_responsable: 2, id_iter_plantilla: 4, origen: 'auto',
    }]);

    const res = await request(app).get('/1/etapas').set('Authorization', clientToken({ id_cliente: 7 }));

    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ nombre_etapa: 'Demanda', nombre_estado_etapa: 'En curso', orden: 1 });
    for (const campo of ['observaciones', 'fecha_vencimiento', 'id_usuario_responsable', 'id_iter_plantilla', 'origen']) {
      expect(res.body[0]).not.toHaveProperty(campo);
    }
  });

  it('el equipo sí ve todo', async () => {
    repos.expedientes.findById.mockResolvedValue({ id: 1, id_cliente: 7, id_usuario: 2 });
    repos.expedientes.findEtapas.mockResolvedValue([{ id: 10, observaciones: 'nota interna' }]);
    const res = await request(app).get('/1/etapas').set('Authorization', adminToken());
    expect(res.body[0].observaciones).toBe('nota interna');
  });
});

// ── Eliminar conserva los archivos; reasignar al abogado responsable ─────────

describe('DELETE /expedientes/:id: los archivos de S3 se conservan', () => {
  it('marca el expediente inactivo y NO toca S3 (antes purgaba la carpeta sin vuelta atrás)', async () => {
    const s3 = require('../../src/services/s3');
    repos.expedientes.findById.mockResolvedValue({ id: 1, id_usuario: 2, numero_de_expediente: 'EXP-001' });
    repos.expedientes.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());

    expect(res.status).toBe(204);
    expect(repos.expedientes.softDelete).toHaveBeenCalledWith(1, '1');
    expect(s3.deletePrefix).not.toHaveBeenCalled();
  });
});

describe('PUT /expedientes/:id: cambiar el abogado responsable', () => {
  const ACTUAL = { id: 1, id_usuario: 2, numero_de_expediente: 'EXP-001' };
  const socioToken = () => lawyerToken({ sub: '7', roles: ['socio'] });

  beforeEach(() => {
    repos.expedientes.findById.mockResolvedValue(ACTUAL);
    repos.expedientes.update.mockResolvedValue({ ...ACTUAL, id_usuario: 9 });
    repos.users.findById.mockResolvedValue({ id: 9, active: true, roles: [{ nombre: 'abogado' }] });
  });

  it('un administrador reasigna a otro abogado del equipo', async () => {
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ id_usuario: 9 });
    expect(res.status).toBe(200);
    expect(repos.expedientes.update).toHaveBeenCalledWith(1, expect.objectContaining({ id_usuario: 9 }), '1');
  });

  it('un socio también', async () => {
    const res = await request(app).put('/1').set('Authorization', socioToken()).send({ id_usuario: 9 });
    expect(res.status).toBe(200);
  });

  it('el abogado responsable NO puede regalar el expediente a otro → 403', async () => {
    const res = await request(app).put('/1').set('Authorization', lawyerToken()).send({ id_usuario: 9 });
    expect(res.status).toBe(403);
    expect(repos.expedientes.update).not.toHaveBeenCalled();
  });

  it('no se puede asignar a un cliente ni a alguien sin rol de equipo → 400', async () => {
    repos.users.findById.mockResolvedValue({ id: 9, active: true, roles: [{ nombre: 'cliente' }] });
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ id_usuario: 9 });
    expect(res.status).toBe(400);
    expect(repos.expedientes.update).not.toHaveBeenCalled();
  });

  it('ni a alguien desactivado o que no existe → 400', async () => {
    repos.users.findById.mockResolvedValue({ id: 9, active: false, roles: [{ nombre: 'abogado' }] });
    expect((await request(app).put('/1').set('Authorization', adminToken()).send({ id_usuario: 9 })).status).toBe(400);
    repos.users.findById.mockResolvedValue(null);
    expect((await request(app).put('/1').set('Authorization', adminToken()).send({ id_usuario: 99 })).status).toBe(400);
  });

  it('mandar el mismo responsable de siempre (formulario completo) no requiere ser admin', async () => {
    repos.expedientes.update.mockResolvedValue(ACTUAL);
    const res = await request(app).put('/1').set('Authorization', lawyerToken()).send({ id_usuario: 2, contraparte: 'X' });
    expect(res.status).toBe(200);
  });

  it('un id_usuario que no es número → 400', async () => {
    const res = await request(app).put('/1').set('Authorization', adminToken()).send({ id_usuario: 'abc' });
    expect(res.status).toBe(400);
  });
});
