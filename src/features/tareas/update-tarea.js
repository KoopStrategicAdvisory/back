'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { tieneRolDeEquipo, assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { tareas, users, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idTarea = Number(req.params.id);
    const existente = await tareas.findById(idTarea);
    if (!existente) throw new AppError(404, 'Tarea no encontrada.');
    const exp = await expedientes.findById(existente.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    if (req.body.id_usuario_asignado) {
      const roles = await users.getRoles(Number(req.body.id_usuario_asignado));
      if (!tieneRolDeEquipo(roles)) throw new AppError(400, 'No se puede asignar una tarea a un cliente.');
    }
    const row = await tareas.update(idTarea, req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Tarea no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
