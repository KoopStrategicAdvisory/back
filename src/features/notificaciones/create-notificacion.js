'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const { notificaciones, expedientes } = require('../../repositories');

const rules = [
  body('id_expediente').isInt({ min: 1 }).withMessage('id_expediente requerido.'),
  body('id_tipo_notificacion').isInt({ min: 1 }).withMessage('El tipo de notificación es requerido.'),
  body('id_medio_notificacion').isInt({ min: 1 }).withMessage('El medio de notificación es requerido.'),
  body('fecha_realizacion').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('La fecha de realización no es válida.'),
  body('fecha_surtimiento').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('La fecha en que surte efecto no es válida.'),
  body('fecha_vencimiento').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('La fecha de vencimiento no es válida.'),
];

async function handler(req, res, next) {
  try {
    const exp = await expedientes.findById(Number(req.body.id_expediente));
    if (!exp) return res.status(404).json({ message: 'No encontrado.' });
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const row = await notificaciones.create(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
