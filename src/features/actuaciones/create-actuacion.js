'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { actuaciones, expedientes } = require('../../repositories');

const rules = [
  body('id_expediente').isInt({ min: 1 }).withMessage('id_expediente requerido.'),
  body('fecha').notEmpty().withMessage('La fecha de actuación es requerida.'),
  body('titulo').trim().notEmpty().withMessage('El título de la actuación es requerido.'),
  // id_tipo_actuacion es NOT NULL en el esquema (actuaciones.id_tipo_actuacion).
  body('id_tipo_actuacion').isInt({ min: 1 }).withMessage('El tipo de actuación es requerido.'),
];

async function handler(req, res, next) {
  try {
    const exp = await expedientes.findById(Number(req.body.id_expediente));
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const row = await actuaciones.create(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
