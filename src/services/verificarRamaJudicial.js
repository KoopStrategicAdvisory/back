'use strict';
const { radicadosPublicos, consultasExternas, users } = require('../repositories');
const ramaJudicial = require('./ramaJudicial');
const notificar = require('./notificacionesCorreo');

// Tiene que calzar exactamente con el label que usa el frontend en
// constants/consultaPortals.js — es el mismo texto libre que se guarda en
// expediente_radicado_publico.organismo.
const ORGANISMO_RAMA_JUDICIAL = 'Consulta de procesos Rama Judicial';

// Cuenta de servicio creada por src/db/sistema-usuario.sql — dueña de los
// registros que este verificador genera solo, para que en la bitácora quede
// claro cuáles revisiones hizo un abogado y cuáles el sistema.
const SISTEMA_EMAIL = 'sistema.rama-judicial@koop.internal';
let _sistemaUserId = null;
async function sistemaUserId() {
  if (_sistemaUserId) return _sistemaUserId;
  const user = await users.findByEmail(SISTEMA_EMAIL);
  if (!user) throw new Error(`No existe la cuenta de servicio ${SISTEMA_EMAIL} — revisa que sistema-usuario.sql se haya ejecutado.`);
  _sistemaUserId = user.id;
  return _sistemaUserId;
}

// Convierte lo que falló (casi siempre un error técnico en inglés) en una frase clara para quien revisa Consultas.
// El detalle técnico se conserva aparte, solo para quien lo necesite.
function mensajeAmigable(e) {
  const codigo = e?.code;
  const estado = e?.response?.status;
  const texto = String(e?.message || '');
  if (texto === 'NO_ENCONTRADO') return 'La Rama Judicial no encontró este radicado. Verifica que el número esté bien escrito.';
  if (codigo === 'ECONNABORTED' || codigo === 'ETIMEDOUT' || /timeout/i.test(texto)) return 'La Rama Judicial no respondió a tiempo. Su portal puede estar lento o caído.';
  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'EHOSTUNREACH'].includes(codigo) || /network/i.test(texto)) return 'No se pudo conectar con la Rama Judicial. Su portal puede estar caído.';
  if (estado === 429) return 'La Rama Judicial está limitando las consultas por ahora. Se reintentará en la próxima revisión.';
  if (estado >= 500) return `El portal de la Rama Judicial tuvo un error (código ${estado}).`;
  if (estado >= 400) return `La Rama Judicial rechazó la consulta (código ${estado}).`;
  return 'No se pudo consultar la Rama Judicial.';
}

function toDateStr(d) {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

// "Actuación nueva" es solo lo que el sistema detecta como NUEVO frente a la revisión anterior (una actuación que antes no
// estaba). Un proceso ya revisado ayer no vuelve a salir como "Actuación nueva" por la misma actuación.
// La única excepción es la PRIMERA vez que se consulta un radicado: no hay con qué comparar, así que se toma como nueva
// solo si es reciente (de los últimos 10 días, contados hacia atrás desde hoy, hora de Bogotá).
const DIAS_ACTUACION_RECIENTE = 10;
function esActuacionReciente(fecha, hoy) {
  if (!fecha) return false;
  const dias = Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${fecha}T00:00:00Z`)) / 86400000);
  return dias >= 0 && dias <= DIAS_ACTUACION_RECIENTE;
}

// Arma la observación con exactamente los 3 datos que pidió Felipe: fecha de
// actuación, actuación y anotación, tal como los devuelve la Rama Judicial.
function observacionDe(actuacion, fechaNueva) {
  const partes = [];
  if (fechaNueva) partes.push(`Fecha de actuación: ${fechaNueva}`);
  if (actuacion?.actuacion) partes.push(`Actuación: ${actuacion.actuacion}`);
  if (actuacion?.anotacion) partes.push(`Anotación: ${actuacion.anotacion}`);
  const detalle = partes.length ? partes.join(' — ') : 'sin actuaciones registradas en el portal.';
  return `Generado automáticamente (Rama Judicial) — ${detalle}`;
}

// Revisa cada radicado publico activo registrado bajo "Consulta de procesos
// Rama Judicial" contra la API real del portal (sin captcha), actualiza el
// cache de ultima actuacion conocida, y genera él mismo el registro del día
// (fecha de actuación, actuación y anotación) a nombre de la cuenta de
// servicio. Solo genera un registro nuevo si hoy todavía no tiene uno, o si
// apareció una actuación realmente distinta a la que ya se conocía — así una
// segunda pasada sin cambios en el mismo día no duplica filas.
async function verificarTodos() {
  const radicados = await radicadosPublicos.findActivosPorOrganismo(ORGANISMO_RAMA_JUDICIAL);
  const resultado = { total: radicados.length, revisados: 0, novedades: 0, registrados: 0, errores: [] };
  const userId = await sistemaUserId();
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

  for (const r of radicados) {
    try {
      // Se vuelve a buscar el proceso en cada revisión: si el radicado tiene varios procesos, siempre se sigue el MÁS
      // RECIENTE (antes se guardaba el primero que salió y nunca se corregía). Si el portal no responde con nada, se
      // conserva el que ya estaba guardado.
      let idProceso = r.id_proceso_rama ? Number(r.id_proceso_rama) : null;
      let actuacion = null;
      const proceso = await ramaJudicial.buscarPorRadicado(r.numero_radicado);
      if (proceso) idProceso = proceso.idProceso;
      if (!idProceso) {
        const mensaje = mensajeAmigable(new Error('NO_ENCONTRADO'));
        await radicadosPublicos.registrarErrorSeguimientoRama(r.id, mensaje);
        resultado.errores.push({ id: r.id, numero_radicado: r.numero_radicado, message: mensaje });
        continue;
      }

      const lista = (await ramaJudicial.actuaciones(idProceso)) || [];
      actuacion = lista[0] ?? null;
      resultado.revisados++;
      // Historial del portal: cada actuación se guarda la primera vez que se ve. Que esto falle no debe impedir la revisión.
      // Devuelve cuántas actuaciones aparecieron DESPUÉS de empezar a vigilar el radicado (0 en la primera carga).
      let nuevasEnElPortal = 0;
      try { nuevasEnElPortal = (await radicadosPublicos.guardarActuacionesExternas(r.id, lista)) || 0; } catch (e) { console.error('[HISTORIAL] no se pudo guardar el historial del portal del radicado', r.id, ':', e.message); }

      const fechaNueva = toDateStr(actuacion?.fechaActuacion);
      const fechaConocida = toDateStr(r.ultima_fecha_actuacion_conocida);
      const textoNuevo = actuacion ? [actuacion.actuacion, actuacion.anotacion].filter(Boolean).join(' — ') : null;
      // Primera consulta de este radicado: no se conocía ninguna actuación, no hay con qué comparar.
      const primeraVez = !fechaConocida;
      // Novedad = la última actuación cambió, o apareció en el portal alguna actuación que no teníamos guardada.
      const huboNovedad = (!!fechaNueva && fechaNueva !== fechaConocida) || nuevasEnElPortal > 0;

      await radicadosPublicos.actualizarSeguimientoRama(r.id, {
        id_proceso_rama: idProceso,
        ultima_fecha_actuacion_conocida: fechaNueva,
        ultima_actuacion_texto: textoNuevo,
      });

      if (huboNovedad) resultado.novedades++;

      const marcarNueva = primeraVez ? esActuacionReciente(fechaNueva, hoy) : huboNovedad;
      if (!r.ultima_consulta_hoy_id || huboNovedad) {
        await consultasExternas.create({
          id_radicado_publico: r.id,
          resultado: marcarNueva ? 'actuacion_nueva' : 'sin_movimiento',
          observacion: observacionDe(actuacion, fechaNueva),
        }, userId);
        resultado.registrados++;
        // El correo sale solo con una actuación realmente nueva (nunca por repetición de una que ya se conocía).
        if (marcarNueva) {
          await notificar.consultaExterna({ id_radicado_publico: r.id, resultado: 'actuacion_nueva', observacion: observacionDe(actuacion, fechaNueva) }, userId);
        }
      }
    } catch (e) {
      const mensaje = mensajeAmigable(e);
      // Que no se pueda dejar constancia del error no debe tumbar la revisión de los demás procesos.
      try { await radicadosPublicos.registrarErrorSeguimientoRama(r.id, mensaje); } catch { /* se informa igual en la respuesta */ }
      resultado.errores.push({ id: r.id, numero_radicado: r.numero_radicado, message: mensaje, detalle: e.message });
    }
  }

  return resultado;
}

module.exports = { verificarTodos, ORGANISMO_RAMA_JUDICIAL, mensajeAmigable, esActuacionReciente };
