'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { calendario } = require('../../repositories');

const rules = [
  body('tipo').isIn(['reunion', 'anuncio']).withMessage('tipo debe ser reunion o anuncio.'),
  body('titulo').trim().notEmpty().withMessage('El título es requerido.'),
  body('fecha').notEmpty().withMessage('La fecha es requerida.'),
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
