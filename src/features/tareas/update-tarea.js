'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { tieneRolDeEquipo } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { tareas, users } = require('../../repositories');

async function handler(req, res, next) {
  try {
    if (req.body.id_usuario_asignado) {
      const roles = await users.getRoles(Number(req.body.id_usuario_asignado));
      if (!tieneRolDeEquipo(roles)) throw new AppError(400, 'No se puede asignar una tarea a un cliente.');
    }
    const row = await tareas.update(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Tarea no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
