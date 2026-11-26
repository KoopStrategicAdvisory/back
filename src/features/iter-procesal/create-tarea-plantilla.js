'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { iterProcesal } = require('../../repositories');

const rules = [
  body('titulo').trim().notEmpty().withMessage('El título es requerido.'),
  body('dias_desde_etapa').optional({ nullable: true }).isInt({ min: 0 }).withMessage('dias_desde_etapa debe ser un entero >= 0.'),
  // H = días hábiles, C = calendario, M = meses (así lo exige la base de datos).
  body('dias_habiles').optional({ nullable: true }).isIn(['H', 'C', 'M']).withMessage('dias_habiles debe ser H (hábiles), C (calendario) o M (meses).'),
];

async function handler(req, res, next) {
  try {
    const row = await iterProcesal.createTareaPlantilla(
      { ...req.body, id_iter_plantilla: Number(req.params.id) },
      req.user.sub
    );
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/:id/tareas',
  middleware: [authenticate, requireRoles('admin'), ...rules, validate],
  handler,
};
