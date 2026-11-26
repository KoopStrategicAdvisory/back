'use strict';
const { soloPropietario, deTablero } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

const { body } = require('express-validator');
const validate = require('../../../middleware/validate');

const rules = [body('nombre').optional().trim().notEmpty().withMessage('El nombre no puede quedar vacío.')];

async function handler(req, res, next) {
  try {
    const row = await kanban.updateTablero(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Tablero no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id', middleware: [authenticate, soloPropietario(deTablero), ...rules, validate], handler };
