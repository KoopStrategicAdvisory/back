'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { expedientes } = require('../../repositories');

// Genera las etapas (y tareas ligadas) de este expediente a partir del iter
// procesal (plantilla) de su tipo/subtipo/pretension. Idempotente: se puede
// llamar varias veces sin duplicar lo que ya exista.
async function handler(req, res, next) {
  try {
    const idExpediente = Number(req.params.id);
    const exp = await expedientes.findById(idExpediente);
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const result = await expedientes.generateEtapasFromPlantilla(idExpediente, req.user.sub);
    res.json(result);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/:id/generar-etapas',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
