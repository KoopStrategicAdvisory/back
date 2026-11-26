'use strict';
const { metrics } = require('@opentelemetry/api');

// Métricas del consumo del aplicativo (lo que interesa del modelo de planes), además de las
// técnicas que ya da OpenTelemetry (peticiones HTTP, tiempos, consultas SQL).
// Sin OpenTelemetry activo, la API devuelve un medidor "vacío": llamar a estos contadores no hace nada.
const meter = metrics.getMeter('koop-negocio');

const subidas = meter.createCounter('koop.documentos.subidos', { description: 'Documentos subidos' });
const bytesSubidos = meter.createCounter('koop.documentos.bytes_subidos', { unit: 'By', description: 'Bytes subidos' });
const rechazos = meter.createCounter('koop.plan.rechazos', { description: 'Acciones bloqueadas por el límite del plan' });
const webhooks = meter.createCounter('koop.pagos.webhooks', { description: 'Avisos recibidos de Mercado Pago' });
const ingresos = meter.createCounter('koop.pagos.ingresos_cop', { description: 'Ingresos aprobados (COP)' });
const pagos = meter.createCounter('koop.pagos.cobros', { description: 'Cobros mensuales reportados por Mercado Pago' });

const registrar = {
  subida(bytes) { subidas.add(1); bytesSubidos.add(Number(bytes || 0)); },
  rechazo(motivo) { rechazos.add(1, { motivo }); }, // 'almacenamiento' | 'usuarios'
  webhook(tipo, resultado) { webhooks.add(1, { tipo: String(tipo || 'desconocido'), resultado }); },
  cobro(estado, monto) { pagos.add(1, { estado: String(estado || 'desconocido') }); if (estado === 'approved') ingresos.add(Number(monto || 0)); },
};

// Los nombres de las personas solo viajan en local; desplegado se identifican por id.
const conNombres = () => (process.env.OTEL_INCLUIR_NOMBRES ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true';

let cache = null;
let cacheAt = 0;
async function leerEstado() {
  if (cache && Date.now() - cacheAt < 60_000) return cache;
  // Carga perezosa: este archivo se usa desde telemetria.js antes de que exista la base.
  const { planes: repo } = require('../repositories');
  const { suscripcionEfectiva } = require('./consumoPlan');
  const { GB, buscarPlan } = require('./planes');
  const [sus, resumen, usuarios, internos] = await Promise.all([
    suscripcionEfectiva(), repo.resumenAlmacenamiento(), repo.usoPorUsuario(), repo.contarUsuariosInternos(),
  ]);
  const plan = buscarPlan(sus.codigo_plan);
  cache = { sus, plan, cuota: Number(sus.almacenamiento_gb) * GB, resumen, usuarios, internos };
  cacheAt = Date.now();
  return cache;
}

function iniciar() {
  const g = (nombre, descripcion, unit) => meter.createObservableGauge(nombre, { description: descripcion, unit });
  const usando = g('koop.almacenamiento.usando', 'Bytes de documentos vigentes (cuentan para el plan)', 'By');
  const guardado = g('koop.almacenamiento.guardado', 'Bytes guardados en total (incluye eliminados conservados)', 'By');
  const eliminados = g('koop.almacenamiento.eliminados', 'Bytes de documentos eliminados que se conservan', 'By');
  const cuota = g('koop.almacenamiento.cuota', 'Bytes que da el plan', 'By');
  const porcentaje = g('koop.almacenamiento.porcentaje', 'Porcentaje del plan en uso', '%');
  const porTipo = g('koop.almacenamiento.por_tipo', 'Bytes vigentes por tipo de archivo', 'By');
  const porUsuario = g('koop.almacenamiento.por_usuario', 'Bytes vigentes por persona que los subió', 'By');
  const docsUsuario = g('koop.documentos.por_usuario', 'Documentos vigentes por persona');
  const usuarios = g('koop.usuarios.internos', 'Usuarios internos activos');
  const maximo = g('koop.usuarios.maximo', 'Tope de usuarios internos del plan (-1 = sin tope)');

  meter.addBatchObservableCallback(async (obs) => {
    let e;
    try { e = await leerEstado(); } catch { return; } // base caída: no reportar este ciclo
    const plan = { plan: e.sus.codigo_plan, gb: Number(e.sus.almacenamiento_gb), vencido: Boolean(e.sus.vencido) };
    obs.observe(usando, e.resumen.bytesUsando, plan);
    obs.observe(guardado, e.resumen.bytesGuardados, plan);
    obs.observe(eliminados, e.resumen.bytesEliminados, plan);
    obs.observe(cuota, e.cuota, plan);
    obs.observe(porcentaje, e.cuota ? (e.resumen.bytesUsando / e.cuota) * 100 : 0, plan);
    for (const t of e.resumen.porTipo) obs.observe(porTipo, t.bytes, { tipo: t.categoria });
    for (const u of e.usuarios) {
      const attrs = { usuario_id: String(u.idUsuario ?? 'sin_autor') };
      if (conNombres()) attrs.usuario = u.nombre;
      obs.observe(porUsuario, u.bytesUsando, attrs);
      obs.observe(docsUsuario, u.docsVigentes, attrs);
    }
    obs.observe(usuarios, e.internos, plan);
    obs.observe(maximo, e.plan?.maxUsuarios ?? -1, plan);
  }, [usando, guardado, eliminados, cuota, porcentaje, porTipo, porUsuario, docsUsuario, usuarios, maximo]);
}

module.exports = { registrar, iniciar };
