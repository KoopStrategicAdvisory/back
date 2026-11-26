'use strict';
// Regresión: un mismo radicado puede devolver varios procesos en la Rama Judicial y SIEMPRE se debe seguir el más
// reciente (antes se tomaba el primero de la lista, que podía ser el viejo).
const { elegirProcesoMasReciente } = require('../../src/services/ramaJudicial');

// Respuesta real (recortada) del radicado 11001311003220250058400: el primero es el viejo, el segundo el actual.
const PROCESOS = [
  { idProceso: 3175529091, idConexion: 320, fechaProceso: null, fechaUltimaActuacion: '2025-11-04T00:00:00' },
  { idProceso: 1836040304, idConexion: 322, fechaProceso: '2025-09-10T00:00:00', fechaUltimaActuacion: '2026-06-16T00:00:00' },
];

describe('elegirProcesoMasReciente', () => {
  test('elige el de la última actuación más nueva, sin importar el orden de la lista', () => {
    expect(elegirProcesoMasReciente(PROCESOS).idProceso).toBe(1836040304);
    expect(elegirProcesoMasReciente([...PROCESOS].reverse()).idProceso).toBe(1836040304);
  });

  test('si empatan en la última actuación, gana el de la fecha de proceso más nueva', () => {
    const empate = [
      { idProceso: 1, fechaProceso: '2024-01-01T00:00:00', fechaUltimaActuacion: '2026-01-01T00:00:00' },
      { idProceso: 2, fechaProceso: '2025-01-01T00:00:00', fechaUltimaActuacion: '2026-01-01T00:00:00' },
    ];
    expect(elegirProcesoMasReciente(empate).idProceso).toBe(2);
  });

  test('un proceso sin fechas pierde frente a uno con fecha', () => {
    const lista = [
      { idProceso: 1, fechaProceso: null, fechaUltimaActuacion: null },
      { idProceso: 2, fechaProceso: '2024-01-01T00:00:00', fechaUltimaActuacion: null },
    ];
    expect(elegirProcesoMasReciente(lista).idProceso).toBe(2);
  });

  test('con uno solo, o ninguno, no falla', () => {
    expect(elegirProcesoMasReciente([{ idProceso: 7 }]).idProceso).toBe(7);
    expect(elegirProcesoMasReciente([])).toBeNull();
    expect(elegirProcesoMasReciente(undefined)).toBeNull();
  });
});
