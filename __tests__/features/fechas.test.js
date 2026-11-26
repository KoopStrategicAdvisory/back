'use strict';
const { aHoraColombia } = require('../../src/utils/fechas');

describe('aHoraColombia: una hora sin zona es hora de Colombia', () => {
  it('"2026-11-15T09:00:00" queda como 09:00 de Colombia (14:00 UTC)', () => {
    const v = aHoraColombia('2026-11-15T09:00:00');
    expect(v).toBe('2026-11-15T09:00:00-05:00');
    expect(new Date(v).toISOString()).toBe('2026-11-15T14:00:00.000Z');
  });

  it('acepta sin segundos y con espacio en vez de T', () => {
    expect(aHoraColombia('2026-11-15T09:00')).toBe('2026-11-15T09:00-05:00');
    expect(aHoraColombia('2026-11-15 09:00:00')).toBe('2026-11-15T09:00:00-05:00');
  });

  it('una fecha sola es la medianoche de Colombia', () => {
    expect(new Date(aHoraColombia('2026-11-15')).toISOString()).toBe('2026-11-15T05:00:00.000Z');
  });

  it('si ya trae zona, se respeta (Z, +00:00, -05:00, -03:00)', () => {
    for (const v of ['2026-11-15T14:00:00.000Z', '2026-11-15T14:00:00+00:00', '2026-11-15T09:00:00-05:00', '2026-11-15T11:00:00-03:00']) {
      expect(aHoraColombia(v)).toBe(v);
    }
  });

  it('no toca lo que no es texto ni lo que no es fecha', () => {
    expect(aHoraColombia(null)).toBeNull();
    expect(aHoraColombia(undefined)).toBeUndefined();
    const d = new Date('2026-11-15T14:00:00Z');
    expect(aHoraColombia(d)).toBe(d);
    expect(aHoraColombia('mañana')).toBe('mañana');
  });
});
