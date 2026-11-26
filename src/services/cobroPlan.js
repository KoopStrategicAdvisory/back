'use strict';
const { planes: repo } = require('../repositories');
const mp = require('./mercadoPago');
const { registrar } = require('./metricasNegocio');

// Días de gracia tras la fecha del próximo cobro: Mercado Pago reintenta los cobros fallidos
// durante unos días antes de rendirse, y no queremos bajar el plan mientras tanto.
const DIAS_GRACIA = 5;

const ESTADOS_MP = { pending: 'pendiente', authorized: 'autorizada', paused: 'pausada', cancelled: 'cancelada' };

function conGracia(fecha) {
  if (!fecha) return null;
  const d = new Date(fecha);
  d.setDate(d.getDate() + DIAS_GRACIA);
  return d;
}

// Lee la suscripción en Mercado Pago (fuente de verdad) y la refleja en KOOP.
// Si quedó autorizada: activa el plan y cancela las suscripciones anteriores (no cobrar doble).
async function sincronizarSuscripcion(mpId) {
  const remota = await mp.obtenerSuscripcion(mpId);
  let local = await repo.findSuscripcionMpPorPreapproval(remota.id);
  if (!local && /^koop-sus-\d+$/.test(remota.external_reference || '')) {
    local = await repo.findSuscripcionMp(Number(remota.external_reference.slice(9)));
  }
  if (!local) return null; // No es una suscripción creada por KOOP.

  const estado = ESTADOS_MP[remota.status] || local.estado;
  local = await repo.actualizarSuscripcionMp(local.id, {
    mp_preapproval_id: remota.id,
    estado,
    proximo_cobro: remota.next_payment_date ?? null,
  });

  if (estado === 'autorizada') {
    await repo.aplicarPlanPagado({
      codigo_plan: local.codigo_plan,
      almacenamiento_gb: local.almacenamiento_gb,
      id_suscripcion_mp: local.id,
      vigente_hasta: conGracia(remota.next_payment_date) ?? conGracia(new Date(Date.now() + 31 * 864e5)),
      id_usuario: local.id_usuario,
    });
    for (const vieja of await repo.suscripcionesActivasExcepto(local.id)) {
      try {
        if (vieja.mp_preapproval_id) await mp.cancelarSuscripcion(vieja.mp_preapproval_id);
        await repo.actualizarSuscripcionMp(vieja.id, { estado: 'cancelada' });
      } catch (e) {
        console.error(`[plan] No se pudo cancelar la suscripción anterior ${vieja.id}:`, e.message);
      }
    }
  }
  // Pausada o cancelada: el plan sigue hasta su vigente_hasta y luego baja solo (ver consumoPlan).
  return local;
}

// Un cobro mensual (authorized_payment). Se registra y, si fue aprobado, extiende la vigencia.
async function registrarCobro(cobroId) {
  const cobro = await mp.obtenerCobro(cobroId);
  const local = cobro.preapproval_id ? await repo.findSuscripcionMpPorPreapproval(cobro.preapproval_id) : null;
  const estadoPago = cobro.payment?.status || cobro.status || 'desconocido';
  const pago = await repo.registrarPago({
    id_suscripcion: local?.id ?? null,
    mp_pago_id: cobro.id,
    monto: cobro.transaction_amount,
    moneda: cobro.currency_id,
    estado: estadoPago,
    fecha_pago: cobro.date_created || cobro.debit_date || null,
  });
  registrar.cobro(estadoPago, cobro.transaction_amount);
  if (local && estadoPago === 'approved') await sincronizarSuscripcion(local.mp_preapproval_id);
  return pago;
}

module.exports = { sincronizarSuscripcion, registrarCobro, DIAS_GRACIA };
