'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { iterProcesal } = require('../../repositories');

// Antes esta regla validaba 'nombre' (requerido) e 'id_combo' (opcional),
// pero el repositorio nunca lee esos campos — lee id_tipo_proc_subtipo_proc_tipo_pre
// e id_etapa, ambos NOT NULL en el esquema y sin validar: cualquier POST
// terminaba en un 500 de la base de datos ("null value in column id_etapa").
const rules = [
  body('id_tipo_proc_subtipo_proc_tipo_pre').isInt({ min: 1 }).withMessage('La materia (combo) es requerida.'),
  body('id_etapa').isInt({ min: 1 }).withMessage('La etapa procesal es requerida.'),
  body('orden').isInt({ min: 0 }).withMessage('El orden es requerido.'),
  body('dias_habiles').optional({ nullable: true }).isIn(['H', 'C', 'M']),
  // NULL = aplica a ambas partes o es del juzgado (comportamiento de siempre).
  // Si se manda, debe ser una calidad real del catalogo (Demandante, Demandado...).
  body('id_calidad_actor').optional({ nullable: true }).isInt({ min: 1 }),
];

async function handler(req, res, next) {
  try {
    const row = await iterProcesal.create(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin'), ...rules, validate],
  handler,
};
