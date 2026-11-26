'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { planes: repo } = require('../../repositories');
const { precioMensual } = require('../../services/planes');
const { assertCabeEnPlan, planSolicitado } = require('../../services/consumoPlan');
const mp = require('../../services/mercadoPago');

const rules = [
  body('codigo_plan').isString().notEmpty().withMessage('El plan es requerido.'),
  body('almacenamiento_gb').optional().isInt({ min: 1 }).withMessage('Almacenamiento inválido.'),
];

const frontUrl = () => (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');

// Inicia el pago de un plan con cobro mensual automático en Mercado Pago. Devuelve la URL
// (init_point) a la que el front redirige al usuario. El plan NO cambia aquí: cambia cuando
// Mercado Pago confirma por webhook que la suscripción quedó autorizada.
async function handler(req, res, next) {
  try {
    if (!mp.configurado()) throw new AppError(503, 'Los pagos en línea aún no están configurados. Habla con el administrador del sistema.');
    const { plan, gb } = planSolicitado(req.body);
    const monto = precioMensual(plan.codigo, gb);
    if (!monto) throw new AppError(400, `El plan ${plan.nombre} (${gb} GB) todavía no tiene precio definido.`);
    await assertCabeEnPlan(plan, gb);

    const local = await repo.crearSuscripcionMp({
      codigo_plan: plan.codigo, almacenamiento_gb: gb, monto, moneda: 'COP', id_usuario: req.user.sub,
    });
    let remota;
    try {
      remota = await mp.crearSuscripcion({
        motivo: `KOOP · Plan ${plan.nombre} (${gb} GB) · mensual`,
        referencia: `koop-sus-${local.id}`,
        email: process.env.MP_PAYER_EMAIL_PRUEBA || req.user.email,
        monto,
        urlRegreso: `${frontUrl()}/admin/plan?pago=retorno&ref=${local.id}`,
      });
    } catch (e) {
      await repo.actualizarSuscripcionMp(local.id, { estado: 'cancelada' });
      console.error('[plan] Mercado Pago rechazó la suscripción:', e.message);
      throw new AppError(502, 'Mercado Pago no pudo iniciar el pago. Intenta de nuevo en unos minutos.');
    }
    await repo.actualizarSuscripcionMp(local.id, {
      mp_preapproval_id: remota.id,
      init_point: remota.init_point,
    });
    res.status(201).json({ id: local.id, url_pago: remota.init_point, monto, moneda: 'COP' });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/checkout',
  middleware: [authenticate, requireRoles('super_admin'), ...rules, validate],
  handler,
};
