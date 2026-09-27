'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { tareas, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idTarea = Number(req.params.id);
    const existente = await tareas.findById(idTarea);
    if (!existente) throw new AppError(404, 'Tarea no encontrada.');
    const exp = await expedientes.findById(existente.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    const row = await tareas.softDelete(idTarea, req.user.sub);
    if (!row) throw new AppError(404, 'Tarea no encontrada.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
