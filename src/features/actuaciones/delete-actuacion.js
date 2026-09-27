'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { actuaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idActuacion = Number(req.params.id);
    const existente = await actuaciones.findById(idActuacion);
    if (!existente) throw new AppError(404, 'Actuación no encontrada.');
    const exp = await expedientes.findById(existente.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    const row = await actuaciones.softDelete(idActuacion, req.user.sub);
    if (!row) throw new AppError(404, 'Actuación no encontrada.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
