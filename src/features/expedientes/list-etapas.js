'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertOwnExpediente } = require('../../middleware/clientScope');
const { expedientes } = require('../../repositories');

// Lo que el cliente NO debe ver de una etapa: notas internas, fechas limite de
// trabajo del equipo y quien la lleva. Ve el nombre, el estado y el avance.
const CAMPOS_INTERNOS_ETAPA = ['observaciones', 'fecha_vencimiento', 'id_usuario_responsable', 'id_iter_plantilla', 'origen'];
function paraCliente(etapa) {
  const limpia = { ...etapa };
  for (const campo of CAMPOS_INTERNOS_ETAPA) delete limpia[campo];
  return limpia;
}

async function handler(req, res, next) {
  try {
    const idExpediente = Number(req.params.id);
    const exp = await expedientes.findById(idExpediente);
    if (!exp) return res.status(404).json({ message: 'Expediente no encontrado.' });
    if (!assertOwnCliente(req, res, exp.id_cliente)) return;
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const rows = await expedientes.findEtapas(idExpediente, { active: req.query.active !== 'false' });
    res.json(isClientOnly(req) ? rows.map(paraCliente) : rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id/etapas', middleware: [authenticate], handler };
