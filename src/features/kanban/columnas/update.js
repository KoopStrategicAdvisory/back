'use strict';
const { soloPropietario, deColumna } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

const { body } = require('express-validator');
const validate = require('../../../middleware/validate');

const rules = [
  body('nombre').optional().trim().notEmpty().withMessage('El nombre no puede quedar vacío.'),
  body('wip_limit').optional({ nullable: true }).isInt({ min: 1 }).withMessage('El límite debe ser un entero >= 1.'),
];

async function handler(req, res, next) {
  try {
    const row = await kanban.updateColumna(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Columna no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id', middleware: [authenticate, soloPropietario(deColumna), ...rules, validate], handler };
