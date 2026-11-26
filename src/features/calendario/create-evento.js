'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { calendario } = require('../../repositories');

const rules = [
  body('tipo').isIn(['reunion', 'anuncio', 'recordatorio']).withMessage('tipo debe ser reunion, anuncio o recordatorio.'),
  body('titulo').trim().notEmpty().withMessage('El título es requerido.'),
  body('fecha').notEmpty().withMessage('La fecha es requerida.'),
  body('hora').optional({ nullable: true }).matches(/^\d{2}:\d{2}(:\d{2})?$/).withMessage('hora debe tener formato HH:mm.'),
  body('aviso_minutos_antes').optional({ nullable: true }).isInt({ min: 0, max: 10080 }).withMessage('aviso_minutos_antes debe ser un número de minutos (0 a 10080).'),
  body('duracion_minutos').optional({ nullable: true }).isInt({ min: 15 }).withMessage('duracion_minutos debe ser un entero mayor o igual a 15.'),
];

async function handler(req, res, next) {
  try {
    const row = await calendario.createEvento(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/eventos',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
