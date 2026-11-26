'use strict';
// Seguridad: un usuario cuyo ÚNICO rol es 'cliente' solo puede ver lo suyo.
// Es la barrera que evita que un cliente lea el expediente, las tareas o los
// documentos de otro cambiando un id en la URL o en la query.

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: { findAll: jest.fn(), count: jest.fn(), findById: jest.fn() },
  tareas: {
    findAll: jest.fn(), count: jest.fn(), findById: jest.fn(), findProximasVencer: jest.fn(),
    findChecklist: jest.fn(), findChecklistById: jest.fn(),
    createChecklistItem: jest.fn(), updateChecklistItem: jest.fn(), softDeleteChecklistItem: jest.fn(),
  },
  documentos: { findAll: jest.fn(), findById: jest.fn() },
  colaboracion: {
    findComentarios: jest.fn(), findComentarioById: jest.fn(), createComentario: jest.fn(),
    updateComentario: jest.fn(), softDeleteComentario: jest.fn(),
    findAdjuntos: jest.fn(), findAdjuntoById: jest.fn(), createAdjunto: jest.fn(), softDeleteAdjunto: jest.fn(),
  },
  calendario: {
    findAgenda: jest.fn(), findEventos: jest.fn(), findEventoById: jest.fn(),
    createEvento: jest.fn(), updateEvento: jest.fn(), softDeleteEvento: jest.fn(),
  },
}));
jest.mock('../../src/services/s3', () => ({ getSignedDownloadUrl: jest.fn() }));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');
const s3 = require('../../src/services/s3');
const { isClientOnly } = require('../../src/middleware/clientScope');

const expedientesApp = makeApp(require('../../src/features/expedientes'));
const tareasApp = makeApp(require('../../src/features/tareas'));
const documentosApp = makeApp(require('../../src/features/documentos'));
const colaboracionApp = makeApp(require('../../src/features/colaboracion'));
const calendarioApp = makeApp(require('../../src/features/calendario'));

const MI_CLIENTE = 5;
const OTRO_CLIENTE = 9;
const miToken = () => clientToken({ id_cliente: MI_CLIENTE });
// id_usuario en EXP_MIO/EXP_AJENO coincide con el sub de lawyerToken()/OTRO_ABOGADO
// para poder probar tambien el scope de "abogado responsable", no solo el de cliente.
const OTRO_ABOGADO = 77;
const otroAbogadoToken = () => lawyerToken({ sub: String(OTRO_ABOGADO) });
const socioToken = () => lawyerToken({ roles: ['socio'] });
const paralegalToken = () => lawyerToken({ roles: ['paralegal'] });
const secretarioToken = () => lawyerToken({ roles: ['secretario'] });
const contadorToken = () => lawyerToken({ roles: ['contador'] });
const EXP_MIO = { id: 10, id_cliente: MI_CLIENTE, id_usuario: 2, numero_de_expediente: 'KOOP-2026-10' };
const EXP_AJENO = { id: 20, id_cliente: OTRO_CLIENTE, id_usuario: OTRO_ABOGADO, numero_de_expediente: 'KOOP-2026-20' };
const TAREA_MIA = { id: 1, id_expediente: EXP_MIO.id };
const TAREA_AJENA = { id: 2, id_expediente: EXP_AJENO.id };
const CHECKLIST_MIO = { id: 100, id_tarea: TAREA_MIA.id };
const CHECKLIST_AJENO = { id: 200, id_tarea: TAREA_AJENA.id };
const COMENTARIO_MIO = { id: 300, id_tarea: TAREA_MIA.id, tipo_entidad: 'tarea' };
const COMENTARIO_AJENO = { id: 400, id_tarea: TAREA_AJENA.id, tipo_entidad: 'tarea' };
const ADJUNTO_MIO = { id: 500, id_tarea: TAREA_MIA.id, tipo_entidad: 'tarea' };
const ADJUNTO_AJENO = { id: 600, id_tarea: TAREA_AJENA.id, tipo_entidad: 'tarea' };

beforeEach(() => {
  // (resetMocks está activo: las implementaciones se fijan aquí, en cada prueba)
  s3.getSignedDownloadUrl.mockResolvedValue('https://s3.example/firmada');
  repos.expedientes.findById.mockImplementation(async (id) => ({ 10: EXP_MIO, 20: EXP_AJENO })[id] ?? null);
  repos.expedientes.findAll.mockResolvedValue([]);
  repos.expedientes.count.mockResolvedValue(0);
  repos.tareas.findAll.mockResolvedValue([]);
  repos.tareas.count.mockResolvedValue(0);
  repos.tareas.findById.mockImplementation(async (id) => ({ 1: TAREA_MIA, 2: TAREA_AJENA })[id] ?? null);
  repos.tareas.findProximasVencer.mockResolvedValue([]);
  repos.tareas.findChecklist.mockResolvedValue([]);
  repos.tareas.findChecklistById.mockImplementation(async (id) => ({ 100: CHECKLIST_MIO, 200: CHECKLIST_AJENO })[id] ?? null);
  repos.tareas.createChecklistItem.mockResolvedValue(CHECKLIST_MIO);
  repos.tareas.updateChecklistItem.mockResolvedValue(CHECKLIST_MIO);
  repos.tareas.softDeleteChecklistItem.mockResolvedValue({ id: 100 });
  repos.documentos.findAll.mockResolvedValue([]);
  repos.colaboracion.findComentarios.mockResolvedValue([]);
  repos.colaboracion.createComentario.mockResolvedValue(COMENTARIO_MIO);
  repos.colaboracion.findComentarioById.mockImplementation(async (id) => ({ 300: COMENTARIO_MIO, 400: COMENTARIO_AJENO })[id] ?? null);
  repos.colaboracion.updateComentario.mockResolvedValue(COMENTARIO_MIO);
  repos.colaboracion.softDeleteComentario.mockResolvedValue({ id: 300 });
  repos.colaboracion.findAdjuntos.mockResolvedValue([]);
  repos.colaboracion.createAdjunto.mockResolvedValue(ADJUNTO_MIO);
  repos.colaboracion.findAdjuntoById.mockImplementation(async (id) => ({ 500: ADJUNTO_MIO, 600: ADJUNTO_AJENO })[id] ?? null);
  repos.colaboracion.softDeleteAdjunto.mockResolvedValue({ id: 500 });
  repos.calendario.findAgenda.mockResolvedValue([]);
  repos.calendario.findEventos.mockResolvedValue([]);
});

describe('isClientOnly', () => {
  const con = (roles) => isClientOnly({ user: { roles } });
  test('solo-cliente → true', () => expect(con(['cliente'])).toBe(true));
  test('cliente que además es abogado → false (es personal de la firma)', () => expect(con(['cliente', 'abogado'])).toBe(false));
  test.each([['abogado'], ['admin'], ['socio'], ['super_admin']])('%s → false', (rol) => expect(con([rol])).toBe(false));
  test('sin roles → false', () => expect(con([])).toBe(false));
});

describe('Expedientes', () => {
  test('la lista de un cliente se fuerza a SU cliente, aunque pida otro por la query', async () => {
    const res = await request(expedientesApp).get(`/?id_cliente=${OTRO_CLIENTE}`).set('Authorization', miToken());

    expect(res.status).toBe(200);
    expect(repos.expedientes.findAll).toHaveBeenCalledWith(expect.objectContaining({ id_cliente: MI_CLIENTE }));
    expect(repos.expedientes.count).toHaveBeenCalledWith(expect.objectContaining({ id_cliente: MI_CLIENTE }));
  });

  test('un cliente sin ficha de cliente vinculada → 403', async () => {
    const res = await request(expedientesApp).get('/').set('Authorization', clientToken());
    expect(res.status).toBe(403);
    expect(repos.expedientes.findAll).not.toHaveBeenCalled();
  });

  test('ve su propio expediente → 200', async () => {
    expect((await request(expedientesApp).get('/10').set('Authorization', miToken())).status).toBe(200);
  });

  test('el expediente de otro cliente → 404 (no 403: no se revela que existe)', async () => {
    const res = await request(expedientesApp).get('/20').set('Authorization', miToken());
    expect(res.status).toBe(404);
    expect(res.body).not.toHaveProperty('numero_de_expediente');
  });

  test('admin/socio/paralegal/secretario sí ven cualquiera', async () => {
    for (const token of [adminToken(), socioToken(), paralegalToken(), secretarioToken()]) {
      expect((await request(expedientesApp).get('/20').set('Authorization', token)).status).toBe(200);
    }
  });
});

describe('Abogado responsable de un expediente (no ve/edita los de otro)', () => {
  test('un abogado ve su propio expediente', async () => {
    expect((await request(expedientesApp).get('/10').set('Authorization', lawyerToken())).status).toBe(200);
  });

  test('un abogado NO ve el expediente de otro abogado → 404', async () => {
    const res = await request(expedientesApp).get('/20').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
  });

  test('el abogado responsable de ese otro expediente sí lo ve', async () => {
    expect((await request(expedientesApp).get('/20').set('Authorization', otroAbogadoToken())).status).toBe(200);
  });

  test('las tareas del expediente de otro abogado → 404 al listar por id_expediente', async () => {
    const res = await request(tareasApp).get(`/?id_expediente=${EXP_AJENO.id}`).set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.tareas.findAll).not.toHaveBeenCalled();
  });

  test('la tarea de otro abogado → 404 al pedirla por id', async () => {
    const res = await request(tareasApp).get(`/${TAREA_AJENA.id}`).set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
  });

  test('socio/paralegal/secretario sí ven la tarea de cualquier abogado', async () => {
    for (const token of [socioToken(), paralegalToken(), secretarioToken()]) {
      expect((await request(tareasApp).get(`/${TAREA_AJENA.id}`).set('Authorization', token)).status).toBe(200);
    }
  });
});

describe('Tareas: son trabajo interno, un cliente del portal no entra', () => {
  const rutas = [
    ['get', '/'],
    ['get', `/?id_expediente=${EXP_MIO.id}`],
    ['get', `/${TAREA_MIA.id}`],
    ['get', '/mis-tareas'],
    ['get', '/proximas-vencer?dias=5'],
    ['get', `/${TAREA_MIA.id}/checklist`],
    ['post', `/${TAREA_MIA.id}/checklist`],
    ['put', `/${TAREA_MIA.id}/checklist/${CHECKLIST_MIO.id}`],
    ['delete', `/${TAREA_MIA.id}/checklist/${CHECKLIST_MIO.id}`],
    ['post', '/'],
    ['put', `/${TAREA_MIA.id}`],
    ['delete', `/${TAREA_MIA.id}`],
  ];

  test.each(rutas)('%s %s → 403 (ni de otro cliente ni las propias)', async (metodo, ruta) => {
    const res = await request(tareasApp)[metodo](ruta).set('Authorization', miToken()).send({ titulo: 'x' });
    expect(res.status).toBe(403);
    expect(repos.tareas.findAll).not.toHaveBeenCalled();
    expect(repos.tareas.findChecklist).not.toHaveBeenCalled();
    expect(repos.tareas.createChecklistItem).not.toHaveBeenCalled();
    expect(repos.tareas.findProximasVencer).not.toHaveBeenCalled();
  });

  test('una cuenta sin ningun rol (registro sin activar) tampoco entra → 403', async () => {
    const sinRol = lawyerToken({ roles: [] });
    expect((await request(tareasApp).get('/').set('Authorization', sinRol)).status).toBe(403);
  });

  test('el personal puede listar sin indicar expediente', async () => {
    expect((await request(tareasApp).get('/').set('Authorization', adminToken())).status).toBe(200);
  });

  test('el personal ve las proximas a vencer de toda la firma', async () => {
    const res = await request(tareasApp).get('/proximas-vencer?dias=5').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(repos.tareas.findProximasVencer).toHaveBeenCalledWith(5);
  });

  test('el personal de la firma accede al checklist de cualquier tarea', async () => {
    expect((await request(tareasApp).get(`/${TAREA_AJENA.id}/checklist`).set('Authorization', adminToken())).status).toBe(200);
  });
});

describe('Comentarios y adjuntos de tarea: internos, un cliente del portal no entra', () => {
  const rutas = [
    ['get', `/comentarios?tipo_entidad=tarea&id_tarea=${TAREA_MIA.id}`],
    ['post', '/comentarios'],
    ['put', `/comentarios/${COMENTARIO_MIO.id}`],
    ['delete', `/comentarios/${COMENTARIO_MIO.id}`],
    ['get', `/adjuntos?tipo_entidad=tarea&id_tarea=${TAREA_MIA.id}`],
    ['post', '/adjuntos'],
    ['delete', `/adjuntos/${ADJUNTO_MIO.id}`],
  ];

  test.each(rutas)('%s %s → 403 aunque la tarea sea de su propio expediente', async (metodo, ruta) => {
    const res = await request(colaboracionApp)[metodo](ruta).set('Authorization', miToken())
      .send({ tipo_entidad: 'tarea', id_tarea: TAREA_MIA.id, contenido: 'x', nombre_archivo: 'x.pdf' });
    expect(res.status).toBe(403);
    expect(repos.colaboracion.findComentarios).not.toHaveBeenCalled();
    expect(repos.colaboracion.createComentario).not.toHaveBeenCalled();
    expect(repos.colaboracion.updateComentario).not.toHaveBeenCalled();
    expect(repos.colaboracion.softDeleteComentario).not.toHaveBeenCalled();
    expect(repos.colaboracion.findAdjuntos).not.toHaveBeenCalled();
    expect(repos.colaboracion.createAdjunto).not.toHaveBeenCalled();
    expect(repos.colaboracion.softDeleteAdjunto).not.toHaveBeenCalled();
  });

  test('el personal de la firma accede a comentarios y adjuntos de cualquier tarea', async () => {
    expect((await request(colaboracionApp).get(`/comentarios?tipo_entidad=tarea&id_tarea=${TAREA_AJENA.id}`).set('Authorization', adminToken())).status).toBe(200);
    expect((await request(colaboracionApp).get(`/adjuntos?tipo_entidad=tarea&id_tarea=${TAREA_AJENA.id}`).set('Authorization', adminToken())).status).toBe(200);
  });
});

describe('Documentos', () => {
  test('la lista de otro cliente → 404 y no se consulta', async () => {
    const res = await request(documentosApp).get(`/?id_expediente=${EXP_AJENO.id}`).set('Authorization', miToken());
    expect(res.status).toBe(404);
    expect(repos.documentos.findAll).not.toHaveBeenCalled();
  });

  test('un cliente solo recibe documentos marcados como visibles para él', async () => {
    await request(documentosApp).get(`/?id_expediente=${EXP_MIO.id}&visibilidad_cliente=false`).set('Authorization', miToken());
    expect(repos.documentos.findAll).toHaveBeenCalledWith(expect.objectContaining({ visibilidad_cliente: true }));
  });

  test('el enlace de descarga de un documento interno (no visible) → 404', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 1, id_expediente: EXP_MIO.id, visibilidad_cliente: false, url_storage: 'k' });
    expect((await request(documentosApp).get('/1/download-url').set('Authorization', miToken())).status).toBe(404);
  });

  test('el enlace de descarga de un documento de otro cliente → 404', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 2, id_expediente: EXP_AJENO.id, visibilidad_cliente: true, url_storage: 'k' });
    expect((await request(documentosApp).get('/2/download-url').set('Authorization', miToken())).status).toBe(404);
  });

  test('el enlace de descarga de su propio documento visible → 200', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 3, id_expediente: EXP_MIO.id, visibilidad_cliente: true, url_storage: 'k' });
    const res = await request(documentosApp).get('/3/download-url').set('Authorization', miToken());
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://s3.example/firmada');
  });
});

describe('Agenda del calendario', () => {
  test('un cliente sin ficha vinculada → 403 y no se consulta', async () => {
    const res = await request(calendarioApp)
      .get('/agenda?fecha_desde=2027-01-01&fecha_hasta=2027-01-31')
      .set('Authorization', clientToken());
    expect(res.status).toBe(403);
    expect(repos.calendario.findAgenda).not.toHaveBeenCalled();
  });

  test('un cliente pide su agenda con su propio id_cliente, no el que venga en la query', async () => {
    const res = await request(calendarioApp)
      .get(`/agenda?fecha_desde=2027-01-01&fecha_hasta=2027-01-31&id_cliente=${OTRO_CLIENTE}`)
      .set('Authorization', miToken());
    expect(res.status).toBe(200);
    expect(repos.calendario.findAgenda).toHaveBeenCalledWith(
      expect.objectContaining({ id_cliente: MI_CLIENTE, id_usuario: undefined })
    );
  });

  test('el personal pide la agenda por id_usuario, sin scope de cliente', async () => {
    const res = await request(calendarioApp)
      .get('/agenda?fecha_desde=2027-01-01&fecha_hasta=2027-01-31&id_usuario=42')
      .set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(repos.calendario.findAgenda).toHaveBeenCalledWith(
      expect.objectContaining({ id_usuario: 42, id_cliente: undefined })
    );
  });

  test('la lista de eventos de un cliente sin ficha vinculada → 403', async () => {
    const res = await request(calendarioApp).get('/eventos').set('Authorization', clientToken());
    expect(res.status).toBe(403);
    expect(repos.calendario.findEventos).not.toHaveBeenCalled();
  });

  test('un cliente solo puede leer eventos, nunca crear/editar/borrar', async () => {
    expect((await request(calendarioApp).post('/eventos').set('Authorization', miToken()).send({ tipo: 'reunion', titulo: 'x', fecha: '2027-01-10' })).status).toBe(403);
    expect((await request(calendarioApp).put('/eventos/1').set('Authorization', miToken()).send({ titulo: 'x' })).status).toBe(403);
    expect((await request(calendarioApp).delete('/eventos/1').set('Authorization', miToken())).status).toBe(403);
  });
});

describe('Secretario y contador', () => {
  test('el secretario ve todos los expedientes (agenda, notificaciones, documentos de todos los casos)', async () => {
    expect((await request(expedientesApp).get(`/${EXP_AJENO.id}`).set('Authorization', secretarioToken())).status).toBe(200);
  });

  test('el secretario puede trabajar tareas (rol operativo), no solo mirarlas', async () => {
    repos.tareas.update = jest.fn().mockResolvedValue(TAREA_AJENA);
    const res = await request(tareasApp).put(`/${TAREA_AJENA.id}`).set('Authorization', secretarioToken()).send({ observaciones: 'x' });
    expect(res.status).toBe(200);
  });

  test('el contador NO ve los expedientes de los abogados (sus pantallas son las de finanzas)', async () => {
    const res = await request(expedientesApp).get(`/${EXP_AJENO.id}`).set('Authorization', contadorToken());
    expect(res.status).toBe(404);
  });
});
