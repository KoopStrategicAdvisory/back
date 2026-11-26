'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { planes: repo } = require('../../repositories');
const mp = require('../../services/mercadoPago');
const { estadoDelPlan } = require('../../services/consumoPlan');

// Cancela el cobro mensual. El plan sigue hasta el final del periodo ya pagado y luego baja
// al Individual (lo guardado no se borra).
async function handler(req, res, next) {
  try {
    const sus = await repo.obtenerSuscripcion();
    const local = sus?.id_suscripcion_mp ? await repo.findSuscripcionMp(sus.id_suscripcion_mp) : null;
    if (!local || local.estado === 'cancelada') throw new AppError(404, 'No hay un cobro mensual activo.');
    if (local.mp_preapproval_id) {
      try { await mp.cancelarSuscripcion(local.mp_preapproval_id); } catch (e) {
        console.error('[plan] Mercado Pago no canceló la suscripción:', e.message);
        throw new AppError(502, 'Mercado Pago no pudo cancelar el cobro. Intenta de nuevo en unos minutos.');
      }
    }
    await repo.actualizarSuscripcionMp(local.id, { estado: 'cancelada' });
    res.json(await estadoDelPlan());
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/cancelar',
  middleware: [authenticate, requireRoles('super_admin')],
  handler,
};
