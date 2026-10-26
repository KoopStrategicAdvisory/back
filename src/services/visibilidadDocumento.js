'use strict';
// Regla general: un documento que se sube es VISIBLE para el cliente, salvo que quien lo sube lo desmarque
// de forma explícita ('false' / false). Si el dato no llega, cuenta como visible.
function visibleParaElCliente(valor) {
  if (valor === undefined || valor === null || valor === '') return true;
  return valor === true || String(valor).toLowerCase() === 'true';
}
module.exports = { visibleParaElCliente };
