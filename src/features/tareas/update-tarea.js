'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { tieneRolDeEquipo, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');

// Quien recibio una tarea de un colega (sin ser responsable del expediente) solo
// puede avanzarla: cambiar su estado y dejar observaciones.
const CAMPOS_DEL_ASIGNADO = ['id_estado_tarea', 'observaciones'];
const AppError = require('../../errors/AppError');
const { tareas, users, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idTarea = Number(req.params.id);
    const existente = await tareas.findById(idTarea);
    if (!existente) throw new AppError(404, 'Tarea no encontrada.');
    const exp = await expedientes.findById(existente.id_expediente);
    const yo = Number(req.user?.sub);
    const esDuenoOSupervisor = puedeVerTodosLosExpedientes(req) || Number(exp?.id_usuario) === yo;
    if (!esDuenoOSupervisor) {
      if (Number(existente.id_usuario_asignado) !== yo) return res.status(404).json({ message: 'No encontrado.' });
      const otros = Object.keys(req.body).filter((k) => !CAMPOS_DEL_ASIGNADO.includes(k));
      if (otros.length) {
        return res.status(403).json({ message: 'En una tarea que te asignaron solo puedes cambiar el estado y las observaciones.' });
      }
    }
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
