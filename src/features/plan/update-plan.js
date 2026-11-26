'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { planes: repo } = require('../../repositories');
const { estadoDelPlan, assertCabeEnPlan, planSolicitado } = require('../../services/consumoPlan');

const rules = [
  body('codigo_plan').isString().notEmpty().withMessage('El plan es requerido.'),
  body('almacenamiento_gb').optional().isInt({ min: 1 }).withMessage('Almacenamiento inválido.'),
];

// Asignar un plan SIN cobro (cortesía, acuerdos por fuera, soporte). Solo el administrador del
// sistema (super_admin). Lo normal es pagar con Mercado Pago (POST /api/plan/checkout).
async function handler(req, res, next) {
  try {
    const { plan, gb } = planSolicitado(req.body);
    await assertCabeEnPlan(plan, gb);
    await repo.guardarSuscripcion({ codigo_plan: plan.codigo, almacenamiento_gb: gb }, req.user.sub);
    res.json(await estadoDelPlan());
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/',
  middleware: [authenticate, requireRoles('super_admin'), ...rules, validate],
  handler,
};
