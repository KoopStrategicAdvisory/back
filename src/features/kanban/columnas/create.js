'use strict';
const { soloPropietario, deTablero } = require('../_acceso');
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const { kanban } = require('../../../repositories');

const rules = [
  body('nombre').trim().notEmpty().withMessage('El nombre es requerido.'),
  body('orden').optional().isInt({ min: 0 }).withMessage('El orden debe ser un entero >= 0.'),
  body('wip_limit').optional({ nullable: true }).isInt({ min: 1 }).withMessage('El límite debe ser un entero >= 1.'),
  body('color').optional({ nullable: true }).matches(/^#[0-9A-Fa-f]{6}$/).withMessage('El color debe ser un código hexadecimal de 6 dígitos, ej: #00FFFF.'),
  body('es_final').optional().isBoolean().withMessage('es_final debe ser verdadero o falso.'),
];

async function handler(req, res, next) {
  try {
    const row = await kanban.createColumna({ ...req.body, id_tablero: Number(req.params.id) }, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}
module.exports = {
  method: 'POST', path: '/:id/columnas',
  middleware: [authenticate, soloPropietario(deTablero), ...rules, validate],
  handler,
};
