'use strict';
// Script de solo lectura que compara S3 contra la base (scripts/auditar-huerfanos-s3.cjs):
// aquí se prueba solo la clasificación, sin S3 ni Postgres.
const { clasificar, carpetaDe, aCsv } = require('../../scripts/auditar-huerfanos-s3.cjs');

const obj = (Key) => ({ Key, Size: 10, LastModified: '2026-10-08T00:00:00Z' });
const fila = (id, url_storage, extra = {}) => ({ id, url_storage, nombre_archivo: `f${id}.pdf`, active: true,
  fecha_eliminacion: null, fecha_purga: null, expediente_activo: true, ...extra });

test('carpetaDe saca el KOOP-2026-N de la key', () => {
  expect(carpetaDe('documentos/KOOP-2026-7/1791498892229-correo.pdf')).toBe('KOOP-2026-7');
  expect(carpetaDe('documentos/suelto.pdf')).toBe('(raiz)');
});

test('clasifica cada objeto según lo que dice la base', () => {
  const objetos = [
    obj('documentos/KOOP-2026-7/1-activo.pdf'),
    obj('documentos/KOOP-2026-7/2-sin-registro.pdf'),
    obj('documentos/KOOP-2026-7/3-eliminado-viejo.pdf'),
    obj('documentos/KOOP-2026-1/4-en-papelera.pdf'),
    obj('documentos/KOOP-2026-1/5-exp-eliminado.pdf'),
    obj('documentos/KOOP-2026-1/6-purgado.pdf'),
    obj('documentos/KOOP-2026-1/'), // marcador de carpeta: se ignora
  ];
  const filas = [
    fila(1, 'documentos/KOOP-2026-7/1-activo.pdf'),
    fila(3, 'documentos/KOOP-2026-7/3-eliminado-viejo.pdf', { active: false }),
    fila(4, 'documentos/KOOP-2026-1/4-en-papelera.pdf', { active: false, fecha_eliminacion: '2026-11-20' }),
    fila(5, 'documentos/KOOP-2026-1/5-exp-eliminado.pdf', { expediente_activo: false }),
    fila(6, 'documentos/KOOP-2026-1/6-purgado.pdf', { active: false, fecha_eliminacion: '2026-09-01', fecha_purga: '2026-10-01' }),
    fila(7, 'documentos/KOOP-2026-3/7-falta.pdf'),
  ];
  const h = clasificar(objetos, filas);
  const por = Object.fromEntries(h.map((x) => [x.key, x.categoria]));
  expect(por).toEqual({
    'documentos/KOOP-2026-7/2-sin-registro.pdf': 'SIN_REGISTRO',
    'documentos/KOOP-2026-7/3-eliminado-viejo.pdf': 'ELIMINADO_SIN_FECHA',
    'documentos/KOOP-2026-1/4-en-papelera.pdf': 'EN_PAPELERA',
    'documentos/KOOP-2026-1/5-exp-eliminado.pdf': 'EXPEDIENTE_ELIMINADO',
    'documentos/KOOP-2026-1/6-purgado.pdf': 'PURGADO_PERO_EXISTE',
    'documentos/KOOP-2026-3/7-falta.pdf': 'FALTA_EN_S3',
  });
  // El documento activo que sí está en S3 no aparece.
  expect(h.find((x) => x.key.endsWith('1-activo.pdf'))).toBeUndefined();
});

test('el CSV escapa comas y comillas', () => {
  const csv = aCsv([{ carpeta: 'KOOP-2026-7', categoria: 'SIN_REGISTRO', key: 'documentos/KOOP-2026-7/a,"b".pdf' }]);
  expect(csv.split('\n')[1]).toBe('KOOP-2026-7,SIN_REGISTRO,"documentos/KOOP-2026-7/a,""b"".pdf",,,,,');
});

test('el script no importa nada que pueda borrar en S3', () => {
  const fuente = require('fs').readFileSync(require.resolve('../../scripts/auditar-huerfanos-s3.cjs'), 'utf8');
  expect(fuente).not.toMatch(/Delete(Object|Objects)Command|deleteObject|deletePrefix|services\/s3/);
});
