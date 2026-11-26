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
  // Solo el administrador puede eliminar una tarea ya creada (a diferencia de
  // crearla/editarla, que sigue siendo de todo el equipo) — pedido explicito,
  // para que borrar algo del trabajo de otro no quede en manos de cualquiera.
  middleware: [authenticate, requireRoles('admin')],
  handler,
};
