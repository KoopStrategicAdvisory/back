'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { planes: repo } = require('../../repositories');
const mp = require('../../services/mercadoPago');
const { sincronizarSuscripcion } = require('../../services/cobroPlan');

// Al volver de Mercado Pago el front pregunta cómo quedó el pago. No se confía en la URL de
// regreso: se consulta a Mercado Pago directamente (sirve también cuando el webhook aún no llega,
// p. ej. en desarrollo local sin túnel).
async function handler(req, res, next) {
  try {
    let local = await repo.findSuscripcionMp(Number(req.params.id));
    if (!local) throw new AppError(404, 'Pago no encontrado.');
    if (local.mp_preapproval_id && mp.configurado() && local.estado === 'pendiente') {
      try { local = (await sincronizarSuscripcion(local.mp_preapproval_id)) || local; } catch (e) {
        console.error('[plan] No se pudo consultar la suscripción en Mercado Pago:', e.message);
      }
    }
    res.json({
      id: local.id, estado: local.estado, codigo_plan: local.codigo_plan,
      almacenamiento_gb: local.almacenamiento_gb, monto: Number(local.monto), moneda: local.moneda,
      proximo_cobro: local.proximo_cobro,
    });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/checkout/:id',
  middleware: [authenticate, requireRoles('super_admin')],
  handler,
};
