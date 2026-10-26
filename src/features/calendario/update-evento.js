'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { calendario } = require('../../repositories');

const rules = [
  body('hora').optional({ nullable: true }).matches(/^\d{2}:\d{2}(:\d{2})?$/).withMessage('hora debe tener formato HH:mm.'),
  body('aviso_minutos_antes').optional({ nullable: true }).isInt({ min: 0, max: 10080 }).withMessage('aviso_minutos_antes debe ser un número de minutos (0 a 10080).'),
  body('duracion_minutos').optional({ nullable: true }).isInt({ min: 15 }).withMessage('duracion_minutos debe ser un entero mayor o igual a 15.'),
];

async function handler(req, res, next) {
  try {
    const row = await calendario.updateEvento(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Evento no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/eventos/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
