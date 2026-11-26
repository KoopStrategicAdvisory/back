'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { notificaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const actual = await notificaciones.findById(Number(req.params.id));
    if (!actual) throw new AppError(404, 'Notificación no encontrada.');
    const exp = await expedientes.findById(actual.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    const row = await notificaciones.softDelete(Number(req.params.id), req.user.sub);
    if (!row) throw new AppError(404, 'Notificación no encontrada.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
