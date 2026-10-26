'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { tareas } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await tareas.confirmarRealizada(Number(req.params.id), req.user.sub);
    if (!row) throw new AppError(404, 'Tarea no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id/confirmar-realizada',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
