'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { clientes } = require('../../repositories');

// Antes el PUT no validaba nada: un nombre vacio, un correo mal escrito o un tipo de
// documento que la base no acepta terminaban en un 500.
const rules = [
  body('nombre').optional().trim().notEmpty().withMessage('El nombre no puede quedar vacío.'),
  body('tipo_persona').optional({ nullable: true }).isIn(['NATURAL', 'JURIDICA']).withMessage('El tipo de persona debe ser NATURAL o JURIDICA.'),
  body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('El correo no es válido.'),
  body('tipo_documento').optional({ nullable: true }).isIn(['CC', 'CE', 'PA', 'NIT', 'TI', 'RC']).withMessage('El tipo de documento debe ser CC, CE, PA, NIT, TI o RC.'),
];

async function handler(req, res, next) {
  try {
    const row = await clientes.update(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Cliente no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
