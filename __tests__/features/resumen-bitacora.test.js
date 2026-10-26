'use strict';
const PDFDocument = require('pdfkit');
const { resumirBitacora, dibujarResumen, frase } = require('../../src/services/resumenBitacora');

const fila = (resultado, extra = {}) => ({ numero_radicado: `1100${Math.random().toString().slice(2, 10)}`, resultado, ...extra });

describe('resumen de la bitácora diaria', () => {
  test('separa los procesos con cambios de los que siguen sin movimiento y los cuenta', () => {
    const rows = [
      fila('sin_movimiento'), fila('sin_movimiento'), fila('actuacion_nueva'),
      fila('termino_corriendo'), fila('actuacion_nueva'),
    ];
    const r = resumirBitacora(rows);
    expect(r.total).toBe(5);
    expect(r.conteo).toEqual({ actuacion_nueva: 2, termino_corriendo: 1, sin_movimiento: 2 });
    expect(r.cambios).toHaveLength(3);
    expect(r.sinMovimiento).toHaveLength(2);
  });

  test('la frase habla en singular y plural y avisa cuando no hubo cambios', () => {
    expect(frase(resumirBitacora([fila('sin_movimiento'), fila('sin_movimiento')])))
      .toBe('Se revisaron 2 procesos en seguimiento. Ninguno tuvo cambios. 2 continuaron sin movimiento.');
    expect(frase(resumirBitacora([fila('actuacion_nueva'), fila('sin_movimiento')])))
      .toBe('Se revisaron 2 procesos en seguimiento. 1 tuvo cambios (1 actuación nueva). 1 continuó sin movimiento.');
    expect(frase(resumirBitacora([fila('actuacion_nueva'), fila('termino_corriendo'), fila('actuacion_nueva')])))
      .toContain('3 tuvieron cambios (2 actuaciones nuevas y 1 término corriendo)');
  });

  test('sin registros no escribe nada y con muchos procesos no se rompe (varias páginas)', () => {
    const vacio = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    expect(dibujarResumen(vacio, []).total).toBe(0);

    const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    const rows = Array.from({ length: 120 }, (_, i) => fila(i % 10 === 0 ? 'actuacion_nueva' : 'sin_movimiento', {
      nombre_cliente: `Cliente ${i}`, nombre_contraparte: 'Contraparte', juzgado_o_autoridad_que_conoce: 'Juzgado 24 Laboral del Circuito de Bogotá',
      observacion: 'Auto fija fecha de audiencia. '.repeat(20),
    }));
    expect(() => dibujarResumen(doc, rows)).not.toThrow();
    expect(doc.bufferedPageRange().count).toBeGreaterThan(1);
  });
});
