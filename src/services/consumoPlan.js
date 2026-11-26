'use strict';
const AppError = require('../errors/AppError');
const { planes: repo } = require('../repositories');
const { GB, buscarPlan, formatoGb, catalogoConPrecios } = require('./planes');
const { registrar } = require('./metricasNegocio');

// Plan por defecto si la fila aún no existe (instalaciones viejas antes de la migración).
const POR_DEFECTO = { codigo_plan: 'enterprise', almacenamiento_gb: 100 };
// Si un plan pagado deja de cobrarse y se vence, la cuenta queda en el plan más pequeño:
// lo guardado no se borra, pero no se puede subir más ni sumar personas hasta volver a pagar.
const AL_VENCER = { codigo_plan: 'individual', almacenamiento_gb: 1 };

// Plan que rige HOY: el guardado, salvo que sea un plan pagado cuya vigencia ya pasó.
async function suscripcionEfectiva() {
  const sus = (await repo.obtenerSuscripcion()) || POR_DEFECTO;
  const vencido = Boolean(sus.vigente_hasta) && new Date(sus.vigente_hasta) < new Date();
  return vencido ? { ...sus, ...AL_VENCER, vencido: true } : { ...sus, vencido: false };
}

async function estadoDelPlan() {
  const sus = await suscripcionEfectiva();
  const plan = buscarPlan(sus.codigo_plan) || buscarPlan(POR_DEFECTO.codigo_plan);
  const [usados, usuarios] = await Promise.all([repo.bytesUsados(), repo.contarUsuariosInternos()]);
  const cuota = Number(sus.almacenamiento_gb) * GB;
  return {
    plan: { ...plan, almacenamientoContratadoGb: Number(sus.almacenamiento_gb) },
    actualizado: sus.updated_at ?? null,
    cobro: {
      pagado: Boolean(sus.id_suscripcion_mp),
      vigenteHasta: sus.vigente_hasta ?? null,
      vencido: sus.vencido,
    },
    almacenamiento: {
      bytesUsados: usados,
      bytesCuota: cuota,
      bytesDisponibles: Math.max(cuota - usados, 0),
      porcentaje: cuota ? Math.min(100, Math.round((usados / cuota) * 1000) / 10) : 0,
    },
    usuarios: { internos: usuarios, maximo: plan.maxUsuarios },
    catalogo: catalogoConPrecios(),
  };
}

// Lanza 413 si `bytesNuevos` no cabe en lo que queda del plan.
async function assertCabeAlmacenamiento(bytesNuevos) {
  const sus = await suscripcionEfectiva();
  const cuota = Number(sus.almacenamiento_gb) * GB;
  const usados = await repo.bytesUsados();
  if (usados + Number(bytesNuevos || 0) > cuota) {
    const plan = buscarPlan(sus.codigo_plan);
    registrar.rechazo('almacenamiento');
    const extra = sus.vencido ? ' El plan pagado se venció; renueva el pago para recuperar tu capacidad.' : '';
    throw new AppError(413,
      `Se alcanzó el límite de almacenamiento del plan ${plan?.nombre ?? ''} (${sus.almacenamiento_gb} GB). ` +
      `Disponible: ${formatoGb(Math.max(cuota - usados, 0))}. Elimina documentos o cambia a un plan mayor.${extra}`);
  }
}

// Lanza 409 si el plan no admite un usuario interno más.
async function assertCupoUsuarioInterno() {
  const sus = await suscripcionEfectiva();
  const plan = buscarPlan(sus.codigo_plan);
  if (!plan || plan.maxUsuarios == null) return;
  const actuales = await repo.contarUsuariosInternos();
  if (actuales >= plan.maxUsuarios) {
    registrar.rechazo('usuarios');
    throw new AppError(409,
      `El plan ${plan.nombre} permite hasta ${plan.maxUsuarios} usuario(s) interno(s) y ya están en uso. ` +
      'Cambia a un plan mayor para agregar más personas al equipo.');
  }
}

// Valida que lo que la firma tiene hoy quepa en el plan destino (para cambiar o pagar uno nuevo).
async function assertCabeEnPlan(plan, gb) {
  const [usados, usuarios] = await Promise.all([repo.bytesUsados(), repo.contarUsuariosInternos()]);
  if (usados > gb * GB) {
    throw new AppError(409, `Hoy se usan ${formatoGb(usados)} de almacenamiento; el plan ${plan.nombre} solo da ${gb} GB.`);
  }
  if (plan.maxUsuarios != null && usuarios > plan.maxUsuarios) {
    throw new AppError(409, `Hay ${usuarios} usuarios internos activos; el plan ${plan.nombre} permite hasta ${plan.maxUsuarios}.`);
  }
}

// Interpreta { codigo_plan, almacenamiento_gb } del cuerpo de la petición.
function planSolicitado(body) {
  const plan = buscarPlan(body?.codigo_plan);
  if (!plan) throw new AppError(400, 'Ese plan no existe.');
  const gb = body?.almacenamiento_gb != null ? Number(body.almacenamiento_gb) : plan.almacenamientoGb[0];
  if (!plan.almacenamientoGb.includes(gb)) {
    throw new AppError(400, `El plan ${plan.nombre} solo admite ${plan.almacenamientoGb.join(' o ')} GB.`);
  }
  return { plan, gb };
}

module.exports = {
  estadoDelPlan, suscripcionEfectiva, assertCabeAlmacenamiento, assertCupoUsuarioInterno,
  assertCabeEnPlan, planSolicitado, POR_DEFECTO, AL_VENCER,
};
