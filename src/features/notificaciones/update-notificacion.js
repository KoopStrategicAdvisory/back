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
    const row = await notificaciones.update(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Notificación no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
