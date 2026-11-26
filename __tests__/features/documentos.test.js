'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  expedientes: { findById: jest.fn() },
  documentos: {
    findAll:    jest.fn(),
    findById:   jest.fn(),
    create:     jest.fn(),
    update:     jest.fn(),
    softDelete: jest.fn(),
    restaurar:  jest.fn(),
  },
}));

// La subida y el borrado hablan con S3: aquí se simulan, nunca se toca el bucket real.
jest.mock('../../src/services/s3', () => ({
  uploadBuffer: jest.fn(),
  deleteObject: jest.fn(),
  documentoPrefix: (n) => `documentos/${n}`,
}));

// El tope de almacenamiento del plan consulta la base: aquí siempre "cabe".
jest.mock('../../src/services/consumoPlan', () => ({
  assertCabeAlmacenamiento: jest.fn().mockResolvedValue(undefined),
}));

const request = require('supertest');
const s3 = require('../../src/services/s3');
const { makeApp, adminToken, lawyerToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/documentos'));

const DOCUMENTO = { id: 1, id_expediente: 4, nombre_archivo: 'demanda.pdf', url_s3: 'https://s3.example.com/demanda.pdf' };

describe('GET /documentos', () => {
  it('returns 200 with list', async () => {
    repos.documentos.findAll.mockResolvedValue([DOCUMENTO]);

    const res = await request(app)
      .get('/?id_expediente=4')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.documentos.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ id_expediente: 4 })
    );
  });

  it('filters by visibilidad_cliente when provided', async () => {
    repos.documentos.findAll.mockResolvedValue([]);

    await request(app)
      .get('/?visibilidad_cliente=true')
      .set('Authorization', adminToken());

    expect(repos.documentos.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ visibilidad_cliente: true })
    );
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(401);
  });
});

describe('GET /documentos/:id', () => {
  it('returns 200 when found', async () => {
    repos.documentos.findById.mockResolvedValue(DOCUMENTO);

    const res = await request(app).get('/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body.nombre_archivo).toBe('demanda.pdf');
  });

  it('returns 404 when not found', async () => {
    repos.documentos.findById.mockResolvedValue(null);

    const res = await request(app).get('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /documentos', () => {
  const EXPEDIENTE = { id: 4, numero_de_expediente: 'KOOP-2026-4', id_usuario: 2 };
  // Subida real: multipart con el archivo + campos, como la hace el front.
  const subir = (token, campos = { id_expediente: '4', id_tipo_documento: '1' }, { archivo = true } = {}) => {
    let req = request(app).post('/').set('Authorization', token);
    for (const [k, v] of Object.entries(campos)) req = req.field(k, v);
    if (archivo) req = req.attach('file', Buffer.from('contenido'), { filename: 'demanda.pdf', contentType: 'application/pdf' });
    return req;
  };

  it('returns 201, sube el archivo a S3 bajo la carpeta del expediente y guarda su key', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.documentos.create.mockResolvedValue(DOCUMENTO);

    const res = await subir(lawyerToken());

    expect(res.status).toBe(201);
    const { key } = s3.uploadBuffer.mock.calls[0][0];
    expect(key).toMatch(/^documentos\/KOOP-2026-4\/\d+-demanda\.pdf$/);
    expect(repos.documentos.create).toHaveBeenCalledWith(
      expect.objectContaining({ id_expediente: 4, id_tipo_documento: 1, nombre_archivo: 'demanda.pdf', url_storage: key, mime_type: 'application/pdf' }),
      '2'
    );
  });

  it('un documento nuevo nace visible para el cliente (regla general) si no se dice lo contrario', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.documentos.create.mockResolvedValue(DOCUMENTO);
    await subir(lawyerToken());
    expect(repos.documentos.create).toHaveBeenCalledWith(expect.objectContaining({ visibilidad_cliente: true }), '2');
  });

  it('si quien lo sube desmarca "visible para el cliente", queda solo para el equipo', async () => {
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    repos.documentos.create.mockResolvedValue(DOCUMENTO);
    await subir(lawyerToken(), { id_expediente: '4', id_tipo_documento: '1', visibilidad_cliente: 'false' });
    expect(repos.documentos.create).toHaveBeenCalledWith(expect.objectContaining({ visibilidad_cliente: false }), '2');
    repos.documentos.create.mockClear();
    await subir(lawyerToken(), { id_expediente: '4', id_tipo_documento: '1', visibilidad_cliente: 'true' });
    expect(repos.documentos.create).toHaveBeenCalledWith(expect.objectContaining({ visibilidad_cliente: true }), '2');
  });

  it('returns 400 when no file is attached', async () => {
    const res = await subir(adminToken(), { id_expediente: '4', id_tipo_documento: '1' }, { archivo: false });
    expect(res.status).toBe(400);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });

  it('returns 400 when id_expediente missing', async () => {
    const res = await subir(adminToken(), { id_tipo_documento: '1' });
    expect(res.status).toBe(400);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });

  it('returns 400 when id_tipo_documento missing', async () => {
    const res = await subir(adminToken(), { id_expediente: '4' });
    expect(res.status).toBe(400);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });

  it('returns 404 when the expediente does not exist', async () => {
    repos.expedientes.findById.mockResolvedValue(null);
    const res = await subir(adminToken());
    expect(res.status).toBe(404);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });

  it('returns 403 when client tries to upload', async () => {
    const { clientToken } = require('../helpers');
    const res = await subir(clientToken());
    expect(res.status).toBe(403);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });
});

describe('PUT /documentos/:id', () => {
  it('returns 200 on update', async () => {
    repos.documentos.findById.mockResolvedValue(DOCUMENTO);
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 1 });
    repos.documentos.update.mockResolvedValue({ ...DOCUMENTO, nombre_archivo: 'demanda_v2.pdf' });

    const res = await request(app)
      .put('/1')
      .set('Authorization', adminToken())
      .send({ nombre_archivo: 'demanda_v2.pdf' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.documentos.update.mockResolvedValue(null);

    const res = await request(app).put('/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /documentos/:id', () => {
  it('returns 204 y CONSERVA el archivo en S3 (eliminar es reversible)', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 1, id_expediente: 4, url_storage: 'documentos/KOOP-2026-4/1-demanda.pdf' });
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 1 });
    repos.documentos.softDelete.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/1').set('Authorization', adminToken());

    expect(res.status).toBe(204);
    expect(repos.documentos.softDelete).toHaveBeenCalled();
    // Regresión: antes se destruía el archivo real en S3 sin vuelta atrás.
    expect(s3.deleteObject).not.toHaveBeenCalled();
  });

  it('returns 404 when not found', async () => {
    repos.documentos.findById.mockResolvedValue(null);
    const res = await request(app).delete('/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
    expect(s3.deleteObject).not.toHaveBeenCalled();
  });

  it('eliminar sigue funcionando aunque S3 esté caído (ya no depende de S3)', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 1, id_expediente: 4, url_storage: 'documentos/x/1-a.pdf' });
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 1 });
    repos.documentos.softDelete.mockResolvedValue({ id: 1 });
    s3.deleteObject.mockRejectedValue(new Error('S3 caído'));

    const res = await request(app).delete('/1').set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });
});

describe('POST /documentos/:id/restaurar', () => {
  it('saca de la papelera un documento eliminado', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 1, id_expediente: 4, active: false, fecha_purga: null });
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 1 });
    repos.documentos.restaurar.mockResolvedValue({ id: 1, active: true });
    const res = await request(app).post('/1/restaurar').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(repos.documentos.restaurar).toHaveBeenCalledWith(1, expect.anything());
  });

  it('409 si el archivo ya se purgó de S3', async () => {
    repos.documentos.findById.mockResolvedValue({ id: 1, id_expediente: 4, active: false, fecha_purga: '2026-11-01' });
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 1 });
    repos.documentos.restaurar.mockClear();
    const res = await request(app).post('/1/restaurar').set('Authorization', adminToken());
    expect(res.status).toBe(409);
    expect(repos.documentos.restaurar).not.toHaveBeenCalled();
  });

  it('404 si no existe', async () => {
    repos.documentos.findById.mockResolvedValue(null);
    const res = await request(app).post('/99/restaurar').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

// Subida en lote. Regresión: con un lote de más de 20 archivos el servidor
// respondía un 500 "Error interno" (límite de multer sin manejar) y la
// pantalla se quedaba pasmada. Ahora el front parte el lote en tandas y, si
// aun así llega una petición con demasiados archivos, el error es claro.
describe('POST /documentos/bulk', () => {
  const EXPEDIENTE = { id: 4, numero_de_expediente: 'KOOP-2026-4', id_usuario: 2 };
  const { MAX_ARCHIVOS_POR_PETICION } = require('../../src/features/documentos/upload-documentos-bulk');
  const subirLote = (token, n, campos = { id_expediente: '4', id_tipo_documento: '1' }) => {
    let req = request(app).post('/bulk').set('Authorization', token);
    for (const [k, v] of Object.entries(campos)) req = req.field(k, v);
    for (let i = 1; i <= n; i += 1) {
      req = req.attach('files', Buffer.from(`contenido ${i}`), { filename: `doc-${i}.txt`, contentType: 'text/plain' });
    }
    return req;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    repos.expedientes.findById.mockResolvedValue(EXPEDIENTE);
    let id = 0;
    repos.documentos.create.mockImplementation(async (d) => ({ id: (id += 1), ...d }));
  });

  it('sube un lote completo (el máximo por petición) y crea un documento por archivo', async () => {
    const res = await subirLote(lawyerToken(), MAX_ARCHIVOS_POR_PETICION);
    expect(res.status).toBe(201);
    expect(res.body.creados).toHaveLength(MAX_ARCHIVOS_POR_PETICION);
    expect(res.body.errores).toEqual([]);
    expect(s3.uploadBuffer).toHaveBeenCalledTimes(MAX_ARCHIVOS_POR_PETICION);
    expect(res.body.creados.map((d) => d.titulo)).toContain('doc-7.txt');
  });

  it('regresión: más archivos de los permitidos en una petición da un 400 claro, no un 500', async () => {
    const res = await subirLote(lawyerToken(), MAX_ARCHIVOS_POR_PETICION + 1);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/demasiados archivos/i);
    expect(repos.documentos.create).not.toHaveBeenCalled();
  });

  it('si un archivo falla a mitad del lote, los demás sí quedan subidos y el fallido se reporta', async () => {
    s3.uploadBuffer.mockImplementation(async ({ key }) => {
      if (key.endsWith('doc-2.txt')) throw new Error('timeout de S3');
    });
    const res = await subirLote(lawyerToken(), 4);
    expect(res.status).toBe(201);
    expect(res.body.creados).toHaveLength(3);
    expect(res.body.errores).toEqual([{ nombre_archivo: 'doc-2.txt', message: 'timeout de S3' }]);
    s3.uploadBuffer.mockReset();
  });

  it('si ningún archivo sube, responde 400 con la lista de fallidos', async () => {
    s3.uploadBuffer.mockRejectedValue(new Error('S3 caído'));
    const res = await subirLote(lawyerToken(), 2);
    expect(res.status).toBe(400);
    expect(res.body.creados).toEqual([]);
    expect(res.body.errores).toHaveLength(2);
    s3.uploadBuffer.mockReset();
  });

  it('un archivo de más de 25 MB da 413 con mensaje claro', async () => {
    const grande = Buffer.alloc(25 * 1024 * 1024 + 1);
    const res = await request(app).post('/bulk').set('Authorization', lawyerToken())
      .field('id_expediente', '4').field('id_tipo_documento', '1')
      .attach('files', grande, { filename: 'enorme.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(413);
    expect(res.body.message).toMatch(/25 MB/);
  });

  it('el cliente no puede subir en lote', async () => {
    const { clientToken } = require('../helpers');
    const res = await subirLote(clientToken(), 2);
    expect(res.status).toBe(403);
    expect(s3.uploadBuffer).not.toHaveBeenCalled();
  });
});
