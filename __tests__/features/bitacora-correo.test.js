'use strict';
// La bitácora diaria en PDF se envía por correo (adjunta) a la cuenta de la firma cada vez que se genera.
process.env.RESEND_API_KEY = 'test-key';
process.env.EMAIL_FROM = 'Koop <avisos@koop.test>';
delete process.env.EMAIL_REDIRIGIR_A;

jest.mock('../../src/repositories', () => ({
  users: { findById: jest.fn() },
  expedientes: {}, clientes: {}, tareas: {}, radicadosPublicos: {}, kanban: {}, avisos: { crear: jest.fn() }, calendario: {},
}));

const repos = require('../../src/repositories');
const notificar = require('../../src/services/notificacionesCorreo');
const { resumirBitacora } = require('../../src/services/resumenBitacora');

const PDF = Buffer.from('%PDF-1.4 contenido de prueba');
const resumen = resumirBitacora([
  { resultado: 'sin_movimiento' }, { resultado: 'sin_movimiento' }, { resultado: 'actuacion_nueva' }, { resultado: 'termino_corriendo' },
]);

let enviado;
beforeEach(() => {
  repos.users.findById.mockResolvedValue({ id: 5, nombre: 'Ana Gómez', email: 'ana@koop.test', active: true });
  delete process.env.BITACORA_CORREO_A;
  enviado = null;
  global.fetch = jest.fn(async (url, init) => { enviado = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 'abc' }) }; });
});

test('envía el PDF adjunto a la cuenta de la firma, con el resumen del día', async () => {
  const r = await notificar.bitacoraDiaria({ fecha: '2026-10-19', pdf: PDF, resumen, actorId: 5 });
  expect(r).toBe(1);
  expect(enviado.to).toBe('koopstrategicadvisory@gmail.com');
  expect(enviado.subject).toBe('Bitácora diaria de consultas — 19 de octubre de 2026');
  const pdf = enviado.attachments.find((a) => a.filename === 'bitacora-diaria-2026-10-19.pdf');
  expect(pdf).toMatchObject({ content_type: 'application/pdf' });
  expect(Buffer.from(pdf.content, 'base64').equals(PDF)).toBe(true);
  // siguen yendo las imágenes de la plantilla
  expect(enviado.attachments.some((a) => a.content_id === 'koop-encabezado')).toBe(true);
  expect(enviado.html).toContain('Procesos revisados');
  expect(enviado.html).toContain('Ana Gómez');
});

test('el destino se puede cambiar y apagar con BITACORA_CORREO_A', async () => {
  process.env.BITACORA_CORREO_A = 'otra@koop.test';
  await notificar.bitacoraDiaria({ fecha: '2026-10-19', pdf: PDF, resumen, actorId: 5 });
  expect(enviado.to).toBe('otra@koop.test');

  enviado = null;
  process.env.BITACORA_CORREO_A = 'no';
  expect(await notificar.bitacoraDiaria({ fecha: '2026-10-19', pdf: PDF, resumen, actorId: 5 })).toBe(0);
  expect(enviado).toBeNull();
});

test('no depende de CORREO_EVENTOS (los demás avisos siguen apagados por defecto)', async () => {
  process.env.CORREO_EVENTOS = '';
  expect(await notificar.bitacoraDiaria({ fecha: '2026-10-19', pdf: PDF, resumen, actorId: 5 })).toBe(1);
});

test('si Resend falla, no lanza error (la descarga del PDF no se rompe)', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 500, text: async () => 'boom' }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await expect(notificar.bitacoraDiaria({ fecha: '2026-10-19', pdf: PDF, resumen, actorId: 5 })).resolves.toBe(0);
});
