'use strict';
// Fechas y horas con zona horaria.
//
// Las audiencias se guardan como `timestamptz` (un instante absoluto). El
// formulario de la aplicacion manda la hora tal como la escribe la persona
// ("2026-11-15T09:00:00", sin zona). Postgres le pone entonces la zona de su
// propia sesion (UTC en la nube), asi que "09:00" quedaba guardado como 09:00
// UTC = 4:00 a. m. en Colombia: un desfase de 5 horas que se notaba en la agenda.
//
// La firma trabaja en hora de Colombia (UTC-5, sin horario de verano), asi que
// una fecha/hora SIN zona se interpreta como hora de Colombia. Si ya trae zona
// ("...Z" o "-05:00") se respeta tal cual.

const OFFSET_COLOMBIA = '-05:00';
const HORA_SIN_ZONA = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const SOLO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

function aHoraColombia(valor) {
  if (typeof valor !== 'string') return valor;
  const v = valor.trim();
  if (HORA_SIN_ZONA.test(v)) return `${v.replace(' ', 'T')}${OFFSET_COLOMBIA}`;
  if (SOLO_FECHA.test(v)) return `${v}T00:00:00${OFFSET_COLOMBIA}`;
  return valor;
}

module.exports = { aHoraColombia, OFFSET_COLOMBIA };
