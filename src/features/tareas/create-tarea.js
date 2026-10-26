'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const { tieneRolDeEquipo, assertOwnExpediente } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { tareas, users, expedientes } = require('../../repositories');
const notificar = require('../../services/notificacionesCorreo');

const rules = [
  body('titulo').trim().notEmpty().withMessage('El título es requerido.'),
  // id_expediente e id_estado_tarea son NOT NULL en el esquema (tareas.id_expediente,
  // tareas.id_estado_tarea); estaban marcados como opcionales, lo que dejaba pasar
  // la validacion y fallar despues con un 500 crudo de Postgres.
  body('id_expediente').isInt({ min: 1 }).withMessage('El expediente es requerido.'),
  body('id_expediente_etapa').optional().isInt({ min: 1 }),
  body('id_estado_tarea').isInt({ min: 1 }).withMessage('El estado de la tarea es requerido.'),
  body('hora_limite').optional({ nullable: true }).matches(/^\d{2}:\d{2}(:\d{2})?$/).withMessage('hora_limite debe tener formato HH:mm.'),
  body('duracion_minutos').optional({ nullable: true }).isInt({ min: 15 }).withMessage('duracion_minutos debe ser un entero mayor o igual a 15.'),
];

async function handler(req, res, next) {
  try {
    const exp = await expedientes.findById(Number(req.body.id_expediente));
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    if (req.body.id_usuario_asignado) {
      const roles = await users.getRoles(Number(req.body.id_usuario_asignado));
      if (!tieneRolDeEquipo(roles)) throw new AppError(400, 'No se puede asignar una tarea a un cliente.');
    }
    const row = await tareas.create(req.body, req.user.sub);
    // Aviso por correo sin esperar (si falla, no afecta a quien creó la tarea).
    if (row.origen === 'manual') notificar.tareaAsignada(row, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
