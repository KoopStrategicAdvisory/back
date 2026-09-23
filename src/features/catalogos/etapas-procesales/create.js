'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const { catalogos } = require('../../../repositories');

// El repositorio lee 'nombre_etapa' e 'id_tipo_proceso' (NOT NULL en el
// esquema) — antes se validaba 'nombre' (que el repo nunca lee) y
// 'id_tipo_proceso' quedaba opcional, asi que un POST bien formado segun
// esta regla terminaba en un 500 de la base de datos.
const rules = [
  body('nombre_etapa').trim().notEmpty().withMessage('El nombre de la etapa es requerido.'),
  body('id_tipo_proceso').isInt({ min: 1 }).withMessage('El tipo de proceso es requerido.'),
];

async function handler(req, res, next) {
  try {
    const row = await catalogos.etapasProcesales.create(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin'), ...rules, validate],
  handler,
};
