'use strict';
// Notas internas de una audiencia que el cliente del portal no debe ver
// (estrategia, quienes van, etc.). Ve fecha, tipo, modalidad, lugar y estado.
const CAMPOS_INTERNOS = ['observaciones', 'asistentes'];

function paraCliente(audiencia) {
  const limpia = { ...audiencia };
  for (const campo of CAMPOS_INTERNOS) delete limpia[campo];
  return limpia;
}

module.exports = { paraCliente };
