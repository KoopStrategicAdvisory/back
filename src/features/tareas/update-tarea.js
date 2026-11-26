'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { tieneRolDeEquipo, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');

// Quien recibio una tarea de un colega (sin ser responsable del expediente) solo
// puede avanzarla: cambiar su estado y dejar observaciones.
const CAMPOS_DEL_ASIGNADO = ['id_estado_tarea', 'observaciones'];
const AppError = require('../../errors/AppError');
const { tareas, users, expedientes } = require('../../repositories');
const notificar = require('../../services/notificacionesCorreo');

const rules = [
  body('hora_limite').optional({ nullable: true }).matches(/^\d{2}:\d{2}(:\d{2})?$/).withMessage('hora_limite debe tener formato HH:mm.'),
  body('duracion_minutos').optional({ nullable: true }).isInt({ min: 15 }).withMessage('duracion_minutos debe ser un entero mayor o igual a 15.'),
];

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
    // Avisos por correo sin esperar (si fallan, no afectan a quien hizo el cambio).
    const cambioResponsable = req.body.id_usuario_asignado !== undefined
      && Number(row.id_usuario_asignado) !== Number(existente.id_usuario_asignado);
    if (cambioResponsable) notificar.tareaAsignada(row, yo);
    if (req.body.id_estado_tarea !== undefined && Number(row.id_estado_tarea) !== Number(existente.id_estado_tarea)) {
      notificar.tareaCambioEstado(row, existente.nombre_estado_tarea, yo);
    }
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
