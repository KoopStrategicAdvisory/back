'use strict';
// Correos automáticos de la plataforma (plantilla de KOOP + el mismo servicio Resend de la confirmación de cuenta).
//
// Reglas que valen para TODOS los eventos:
//  - Nunca se bloquea ni se rompe la acción de la persona: si el correo falla, solo se deja constancia en la
//    terminal del servidor (por eso cada función atrapa sus errores y no se espera con await en los endpoints).
//  - A quien hizo la acción no se le avisa de lo que él mismo acaba de hacer.
//  - Solo se escribe a cuentas activas que tengan correo; a la misma persona nunca le llega dos veces el mismo aviso.
//  - Si no hay RESEND_API_KEY (desarrollo), no se envía nada (sendEmail lo registra y sigue).
const { sendTemplated } = require('./email');
const { users, expedientes, clientes, tareas, radicadosPublicos, kanban, avisos, calendario } = require('../repositories');

// ── Qué avisos están encendidos ──────────────────────────────────────────────
// Por defecto TODOS están apagados: cada evento se enciende a propósito, escribiendo su nombre en CORREO_EVENTOS
// (separados por coma) en el .env y reiniciando el backend. Ejemplo: CORREO_EVENTOS=tarea_asignada,tarea_por_vencer
// Nombres disponibles: expediente_creado, tarea_asignada, tarea_estado, tarea_finalizada, consulta_externa,
// tarea_por_vencer, revisor_par, recordatorio, tablero. (El correo de confirmar cuenta y el de restablecer contraseña no dependen
// de esta lista: son parte de entrar a la plataforma.)
const eventoActivo = (evento) => String(process.env.CORREO_EVENTOS || '').split(',').map((s) => s.trim()).filter(Boolean).includes(evento);

const frontUrl = () => (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');

// ── utilidades ───────────────────────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// "2026-10-07" (o un Date de una columna `date`) -> "7 de octubre de 2026"
function fechaLarga(valor) {
  if (!valor) return null;
  const s = valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return String(valor);
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}`;
}

function fechaHoraBogota(valor) {
  if (!valor) return null;
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'long', timeStyle: 'short' }).format(d);
}

const hoyBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const primerNombre = (nombre) => String(nombre || '').trim().split(/\s+/)[0] || '';
const saludoA = (nombre) => (primerNombre(nombre) ? `Hola ${primerNombre(nombre)},` : 'Hola,');
const esCompletada = (nombre) => /^completada$/i.test(String(nombre || ''));

// Convierte ids en { id, nombre, email } de cuentas activas con correo, sin repetidos y sin quien hizo la acción.
async function resolverDestinatarios(ids, { excluir } = {}) {
  const vistos = new Set();
  const salida = [];
  for (const id of ids) {
    const n = Number(id);
    if (!n || vistos.has(n) || n === Number(excluir)) continue;
    vistos.add(n);
    const u = await users.findById(n);
    if (!u || u.active === false || !String(u.email || '').trim()) continue;
    salida.push({ id: n, nombre: u.nombre, email: u.email });
  }
  return salida;
}

// Corre `fn` sin dejar que un fallo se propague. Devuelve cuántos correos salieron.
async function segura(evento, fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(`[CORREO] no se pudo enviar el aviso "${evento}":`, e.message);
    return 0;
  }
}

// Cada correo deja además su aviso en el centro de notificaciones (la campana junto a la foto de perfil) de quien
// lo recibe, si esa persona tiene cuenta en la plataforma. Se guarda aunque el correo falle o no se envíe: el aviso
// dentro de la aplicación no depende de Resend.
const TIPO_DE_AVISO = {
  'Nueva tarea': 'tarea_asignada',
  'Tarea actualizada': 'tarea_estado',
  'Tarea finalizada': 'tarea_finalizada',
  'Nuevo expediente': 'expediente_creado',
  'Consulta externa': 'consulta_externa',
  'Tarea por vencer': 'tarea_por_vencer',
  'Revisión entre pares': 'revisor_par',
  'Prueba · Tablero': 'tablero',
  Recordatorio: 'recordatorio',
};

// El enlace se guarda relativo (/admin/tareas): así sirve en cualquier dirección donde esté publicada la aplicación.
function enlaceRelativo(url) {
  if (!url) return null;
  const base = frontUrl();
  return String(url).startsWith(base) ? String(url).slice(base.length) || '/' : url;
}

async function crearAviso(destinatario, contenido) {
  if (!destinatario.id) return;
  try {
    await avisos.crear({
      id_usuario: destinatario.id,
      tipo: TIPO_DE_AVISO[contenido.etiqueta] || 'general',
      titulo: contenido.titulo,
      mensaje: contenido.resumen || contenido.parrafos?.[0] || null,
      enlace: enlaceRelativo(contenido.boton?.url),
    });
  } catch (e) {
    console.error('[AVISOS] no se pudo guardar el aviso en el centro de notificaciones:', e.message);
  }
}

// Entrega un aviso a una persona: primero el del centro de notificaciones, luego el correo.
async function entregar(destinatario, contenido) {
  await crearAviso(destinatario, contenido);
  return sendTemplated({ to: destinatario.email, ...contenido });
}

async function enviarA(destinatarios, armar) {
  let enviados = 0;
  let primerError = null;
  for (const d of destinatarios) {
    try {
      const r = await entregar(d, armar(d));
      if (!r?.skipped) enviados++;
    } catch (e) {
      // Que falle el correo de una persona no impide avisar a las demás.
      primerError = primerError || e;
    }
  }
  if (primerError) throw primerError;
  return enviados;
}

const nombreDe = async (id) => (id ? (await users.findById(Number(id)))?.nombre || null : null);

function datosDeTarea(t, extra = []) {
  const limite = [fechaLarga(t.fecha_limite), t.hora_limite ? String(t.hora_limite).slice(0, 5) : null].filter(Boolean).join(' · ');
  return [
    ['Tarea', t.titulo],
    ['Expediente', t.numero_de_expediente],
    ['Prioridad', t.nombre_prioridad],
    ['Fecha límite', limite || null],
    ...extra,
  ];
}

const botonTareas = { texto: 'Ver mis tareas', url: null };
const enlaceTareas = () => ({ ...botonTareas, url: `${frontUrl()}/admin/tareas` });

// ── 1. Registro: el correo de confirmación de cuenta ya usa la plantilla (ver email.js: sendVerificationEmail). ──

// ── 2. Creación de un expediente → se le avisa al cliente ────────────────────
async function expedienteCreado(expediente, actorId) {
  return segura('expediente creado', async () => {
    if (!eventoActivo('expediente_creado')) return 0;
    const exp = await expedientes.findById(Number(expediente.id));
    if (!exp?.id_cliente) return 0;
    const cliente = await clientes.findById(Number(exp.id_cliente));
    if (!cliente) return 0;
    const tienePortal = !!cliente.portal_email && cliente.portal_activo !== false;
    const correo = String((tienePortal ? cliente.portal_email : cliente.email) || '').trim();
    if (!correo) return 0;
    const materia = [exp.nombre_tipo_proceso, exp.nombre_subtipo_proceso, exp.nombre_tipo_pretension].filter(Boolean).join(' · ');
    return enviarA([{ id: tienePortal ? Number(cliente.portal_user_id) || null : null, nombre: cliente.nombre, email: correo }], (d) => ({
      subject: `Abrimos tu expediente ${exp.numero_de_expediente} — Koop Strategic Advisory`,
      etiqueta: 'Nuevo expediente',
      titulo: 'Abrimos tu expediente',
      resumen: `Tu expediente ${exp.numero_de_expediente} ya está registrado en Koop Strategic Advisory.`,
      saludo: saludoA(d.nombre),
      parrafos: [
        'Registramos tu caso en nuestra plataforma de gestión jurídica. Estos son los datos principales:',
      ],
      datos: [
        ['Expediente', exp.numero_de_expediente],
        ['Radicado del despacho', exp.numero_radicado_despacho],
        ['Materia', materia],
        ['Tu calidad en el proceso', exp.calidad_usuario],
        ['Despacho', exp.juzgado_o_autoridad_que_conoce],
        ['Abogado responsable', exp.nombre_usuario],
      ],
      boton: tienePortal ? { texto: 'Ver mi expediente', url: `${frontUrl()}/mi-expediente` } : undefined,
      nota: tienePortal
        ? 'Puedes seguir el avance de tu caso en cualquier momento desde el portal.'
        : `Para seguir el avance de tu caso en línea, regístrate en ${frontUrl()}/register con este mismo correo y quedará vinculado automáticamente.`,
    }));
  });
}

// ── 3. Nueva tarea asignada ──────────────────────────────────────────────────
async function tareaAsignada(tareaRow, actorId) {
  return segura('tarea asignada', async () => {
    if (!eventoActivo('tarea_asignada')) return 0;
    if (!tareaRow?.id_usuario_asignado) return 0;
    const t = await tareas.findById(Number(tareaRow.id));
    if (!t) return 0;
    const dest = await resolverDestinatarios([t.id_usuario_asignado], { excluir: actorId });
    const asignador = await nombreDe(actorId);
    return enviarA(dest, (d) => ({
      subject: `Nueva tarea asignada: ${t.titulo}`,
      etiqueta: 'Nueva tarea',
      titulo: 'Te asignaron una tarea',
      resumen: `${t.titulo} — expediente ${t.numero_de_expediente || ''}`.trim(),
      saludo: saludoA(d.nombre),
      parrafos: [`${asignador ? `${asignador} te` : 'Te'} asignó una tarea nueva.`, ...(t.descripcion ? [t.descripcion] : [])],
      datos: datosDeTarea(t, [['Asignada por', asignador]]),
      boton: enlaceTareas(),
    }));
  });
}

// ── 4. Cambio de estado de una tarea ─────────────────────────────────────────
async function tareaCambioEstado(tareaRow, estadoAnterior, actorId) {
  return segura('cambio de estado de tarea', async () => {
    const t = await tareas.findById(Number(tareaRow.id));
    if (!t) return 0;
    if (esCompletada(t.nombre_estado_tarea)) return eventoActivo('tarea_finalizada') ? tareaFinalizadaSinProteccion(t, actorId) : 0;
    if (!eventoActivo('tarea_estado')) return 0;
    if (String(estadoAnterior || '') === String(t.nombre_estado_tarea || '')) return 0;
    const dest = await resolverDestinatarios([t.id_usuario_asignado, t.id_usuario_creador], { excluir: actorId });
    const quien = await nombreDe(actorId);
    return enviarA(dest, (d) => ({
      subject: `Cambió el estado de la tarea: ${t.titulo}`,
      etiqueta: 'Tarea actualizada',
      titulo: 'Cambió el estado de una tarea',
      resumen: `${t.titulo}: ${estadoAnterior || '—'} → ${t.nombre_estado_tarea}`,
      saludo: saludoA(d.nombre),
      parrafos: [`${quien ? `${quien} cambió` : 'Se cambió'} el estado de una tarea en la que participas.`],
      datos: datosDeTarea(t, [['Estado anterior', estadoAnterior], ['Estado nuevo', t.nombre_estado_tarea], ['Cambio hecho por', quien]]),
      boton: enlaceTareas(),
    }));
  });
}

// ── 5. Finalización de una tarea ─────────────────────────────────────────────
async function tareaFinalizadaSinProteccion(t, actorId) {
  const exp = await expedientes.findById(Number(t.id_expediente));
  const dest = await resolverDestinatarios([t.id_usuario_creador, exp?.id_usuario, t.id_usuario_asignado], { excluir: actorId });
  const quien = await nombreDe(actorId);
  return enviarA(dest, (d) => ({
    subject: `Tarea finalizada: ${t.titulo}`,
    etiqueta: 'Tarea finalizada',
    titulo: 'Se finalizó una tarea',
    resumen: `${t.titulo} quedó completada.`,
    saludo: saludoA(d.nombre),
    parrafos: [
      `${quien ? `${quien} marcó` : 'Se marcó'} como completada una tarea de la que haces parte.`,
      'Revísala y, si todo está en orden, confirma su terminación desde Tareas.',
    ],
    datos: datosDeTarea(t, [
      ['Finalizada por', quien],
      ['Finalizada el', fechaHoraBogota(t.fecha_completado)],
      ['Checklist', t.checklist_total ? `${t.checklist_total - t.checklist_pendientes} de ${t.checklist_total} ítems` : null],
    ]),
    boton: enlaceTareas(),
  }));
}

async function tareaFinalizada(tareaRow, actorId) {
  return segura('tarea finalizada', async () => {
    if (!eventoActivo('tarea_finalizada')) return 0;
    const t = await tareas.findById(Number(tareaRow.id));
    return t ? tareaFinalizadaSinProteccion(t, actorId) : 0;
  });
}

// ── 6. Actualización por consultas externas ──────────────────────────────────
const TITULO_RESULTADO = { actuacion_nueva: 'Hay una actuación nueva', termino_corriendo: 'Hay un término corriendo' };
const ETIQUETA_RESULTADO = { actuacion_nueva: 'Actuación nueva', termino_corriendo: 'Término corriendo' };

async function consultaExterna({ id_radicado_publico, resultado, observacion }, actorId) {
  return segura('consulta externa', async () => {
    if (!eventoActivo('consulta_externa') || !TITULO_RESULTADO[resultado]) return 0;
    const rp = await radicadosPublicos.findById(Number(id_radicado_publico));
    if (!rp?.id_expediente) return 0;
    const exp = await expedientes.findById(Number(rp.id_expediente));
    if (!exp) return 0;
    const dest = await resolverDestinatarios([exp.id_usuario], { excluir: actorId });
    const detalle = String(observacion || '').replace(/^Generado automáticamente \(Rama Judicial\) — /, '');
    return enviarA(dest, (d) => ({
      subject: `${ETIQUETA_RESULTADO[resultado]} en el expediente ${exp.numero_de_expediente}`,
      etiqueta: 'Consulta externa',
      titulo: TITULO_RESULTADO[resultado],
      resumen: `${ETIQUETA_RESULTADO[resultado]} — ${exp.numero_de_expediente}`,
      saludo: saludoA(d.nombre),
      parrafos: ['La revisión de las consultas externas encontró una novedad en uno de tus procesos.'],
      datos: [
        ['Expediente', exp.numero_de_expediente],
        ['Cliente', exp.nombre_cliente],
        ['Radicado consultado', rp.numero_radicado],
        ['Fuente', rp.organismo],
        ['Resultado', ETIQUETA_RESULTADO[resultado]],
        ['Detalle', detalle],
      ],
      boton: { texto: 'Abrir consultas', url: `${frontUrl()}/consultas` },
    }));
  });
}

// ── 7. Tarea cerca de finalizar (la corre un cron diario, ver index.js) ──────
const DIAS_AVISO_VENCIMIENTO = 2;

function cuandoVence(fechaLimite, hoy) {
  const fecha = fechaLimite instanceof Date ? fechaLimite.toISOString().slice(0, 10) : String(fechaLimite).slice(0, 10);
  const dias = Math.round((Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86400000);
  if (dias <= 0) return 'vence hoy';
  if (dias === 1) return 'vence mañana';
  return `vence en ${dias} días`;
}

async function avisarTareasPorVencer() {
  const resultado = { revisadas: 0, enviados: 0, errores: 0 };
  if (!eventoActivo('tarea_por_vencer')) return resultado;
  const hoy = hoyBogota();
  const pendientes = await tareas.findPorVencerSinAviso(hoy, DIAS_AVISO_VENCIMIENTO);
  resultado.revisadas = pendientes.length;
  for (const t of pendientes) {
    try {
      const dest = await resolverDestinatarios([t.id_usuario_asignado]);
      const cuando = cuandoVence(t.fecha_limite, hoy);
      let salio = dest.length === 0; // sin a quién avisar: se marca para no reintentar cada día
      for (const d of dest) {
        let r = null;
        try {
          r = await entregar(d, {
          subject: `Tu tarea ${cuando}: ${t.titulo}`,
          etiqueta: 'Tarea por vencer',
          titulo: `Tu tarea ${cuando}`,
          resumen: `${t.titulo} — ${fechaLarga(t.fecha_limite)}`,
          saludo: saludoA(d.nombre),
          parrafos: ['Esta tarea está cerca de su fecha límite y todavía no está completada.'],
          datos: datosDeTarea(t, [['Estado', t.nombre_estado_tarea]]),
          boton: enlaceTareas(),
          });
        } catch (e) {
          resultado.errores++;
          console.error(`[CORREO] no se pudo enviar el correo de vencimiento de la tarea ${t.id}:`, e.message);
        }
        if (r && !r.skipped) resultado.enviados++;
        // Con el aviso ya guardado en el centro de notificaciones (o el correo enviado) se da por avisada: así no se
        // repite todos los días el mismo aviso si el correo no sale.
        if (d.id || (r && !r.skipped)) salio = true;
      }
      if (salio) await tareas.marcarAvisoVencimiento(t.id);
    } catch (e) {
      resultado.errores++;
      console.error(`[CORREO] no se pudo avisar del vencimiento de la tarea ${t.id}:`, e.message);
    }
  }
  return resultado;
}

// ── Recordatorios del calendario (evento "recordatorio") ─────────────────────
// Un recordatorio avisa por correo (y en la campana) a su responsable a la hora que se marcó, o con la anticipación
// que se eligió. Lo revisa un cron cada minuto (index.js); cada recordatorio sale UNA sola vez. El asunto lleva el
// título del recordatorio y el cuándo — es lo que se alcanza a leer en la notificación del celular.
const hora12 = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
};
const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
function diasDesdeHoy(fecha, hoy) {
  return Math.round((Date.parse(`${ymd(fecha)}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86400000);
}
function cuandoEs(ev, hoy) {
  const dias = diasDesdeHoy(ev.fecha, hoy);
  const dia = dias === 0 ? 'hoy' : dias === 1 ? 'mañana' : dias === -1 ? 'ayer' : fechaLarga(ev.fecha).replace(/ de \d{4}$/, '');
  return ev.hora ? `${dia} ${hora12(ev.hora)}` : dia;
}
const textoAnticipacion = (min) => (min >= 1440 && min % 1440 === 0 ? `${min / 1440} ${min === 1440 ? 'día' : 'días'} antes` : min >= 60 && min % 60 === 0 ? `${min / 60} ${min === 60 ? 'hora' : 'horas'} antes` : `${min} minutos antes`);

async function enviarRecordatorios() {
  const resultado = { revisados: 0, enviados: 0, errores: 0 };
  if (!eventoActivo('recordatorio')) return resultado;
  const pendientes = await calendario.findRecordatoriosPorAvisar();
  resultado.revisados = pendientes.length;
  const hoy = hoyBogota();
  for (const ev of pendientes) {
    // Se reclama primero: si dos revisiones coinciden, solo una lo envía.
    if (!(await calendario.marcarAvisoEnviado(ev.id))) continue;
    try {
      const dest = await resolverDestinatarios([ev.id_usuario_responsable || ev.id_usuario_creador]);
      const cuando = cuandoEs(ev, hoy);
      const detalle = String(ev.descripcion || '').trim();
      for (const d of dest) {
        await entregar(d, {
          subject: `⏰ ${ev.titulo} — ${cuando}`,
          prioridad: true,
          etiqueta: 'Recordatorio',
          titulo: ev.titulo,
          resumen: [cuando, ev.numero_de_expediente && `Exp. ${ev.numero_de_expediente}`, detalle && detalle.replace(/\s+/g, ' ').slice(0, 90)].filter(Boolean).join(' · '),
          saludo: saludoA(d.nombre),
          parrafos: [ev.aviso_minutos_antes > 0
            ? `Te avisamos ${textoAnticipacion(ev.aviso_minutos_antes)} del momento que marcaste en el calendario.`
            : 'Este es el momento que marcaste en el calendario.'],
          datos: [
            ['Cuándo', `${fechaLarga(ev.fecha)}${ev.hora ? ` · ${hora12(ev.hora)}` : ''}`],
            ['Expediente', ev.numero_de_expediente],
            ['Cliente', ev.nombre_cliente],
            ['Detalle', detalle],
          ],
          boton: ev.id_expediente
            ? { texto: 'Abrir el expediente', url: `${frontUrl()}/admin/expedientes/${ev.id_expediente}` }
            : { texto: 'Abrir el calendario', url: `${frontUrl()}/admin/agenda` },
        });
        resultado.enviados++;
      }
    } catch (e) {
      resultado.errores++;
      await calendario.liberarAviso(ev.id).catch(() => {});
      console.error(`[CORREO] no se pudo enviar el recordatorio ${ev.id}:`, e.message);
    }
  }
  return resultado;
}

// ── Prueba: aviso cada vez que alguien mueve una tarjeta del tablero (evento "tablero") ────────────
// Le llega solo a quien movió la tarjeta (nunca a otra persona). Sirve para probar el envío; se enciende con
// CORREO_EVENTOS=tablero.

async function kanbanMovimiento({ id_tarea, id_columna, id_tablero }, actorId) {
  return segura('movimiento en el tablero', async () => {
    if (!eventoActivo('tablero')) return 0;
    const yo = await resolverDestinatarios([actorId]);
    if (!yo.length) { console.log(`[CORREO] aviso de prueba del tablero: la cuenta ${actorId} no tiene correo o está inactiva; no se envió.`); return 0; }
    const t = id_tarea ? await tareas.findById(Number(id_tarea)) : null;
    const columna = id_columna ? await kanban.findColumnaById(Number(id_columna)) : null;
    const salieron = await enviarA(yo, (d) => ({
      subject: `Prueba: moviste una tarjeta del tablero${t ? ` — ${t.titulo}` : ''}`,
      etiqueta: 'Prueba · Tablero',
      titulo: 'Se movió una tarjeta del tablero',
      resumen: t ? `${t.titulo} → ${columna?.nombre || 'otra columna'}` : 'Movimiento en el tablero',
      saludo: saludoA(d.nombre),
      parrafos: ['Este es un correo de prueba: te llega cada vez que mueves una tarjeta en el tablero, para comprobar que el envío funciona.'],
      datos: [
        ['Tarjeta', t ? t.titulo : 'Etapa del expediente'],
        ['Expediente', t?.numero_de_expediente],
        ['Columna destino', columna?.nombre],
        ['Estado de la tarea', t?.nombre_estado_tarea],
        ['Hora', fechaHoraBogota(new Date())],
        ['Tablero n.º', id_tablero],
      ],
      boton: { texto: 'Abrir el tablero', url: `${frontUrl()}/admin/tareas` },
      nota: 'Para apagar este aviso de prueba, quita "tablero" de CORREO_EVENTOS en el .env y reinicia el backend.',
    }));
    console.log(`[CORREO] aviso de prueba del tablero: ${salieron ? `enviado a ${yo[0].email}` : 'no se envió (falta RESEND_API_KEY)'}.`);
    return salieron;
  });
}

// ── Bitácora diaria en PDF ───────────────────────────────────────────────────
// Cada vez que alguien genera la bitácora del día, el PDF se envía como adjunto a la cuenta de la firma. A diferencia de
// los demás avisos NO depende de CORREO_EVENTOS: es una constancia que debe llegar siempre. Se puede cambiar el destino
// con BITACORA_CORREO_A=<correo> en el .env, o apagar con BITACORA_CORREO_A=no.
const BITACORA_CORREO_POR_DEFECTO = 'koopstrategicadvisory@gmail.com';
const destinoBitacora = () => {
  const v = process.env.BITACORA_CORREO_A;
  if (v === undefined || String(v).trim() === '') return BITACORA_CORREO_POR_DEFECTO;
  return /^(no|off|apagado)$/i.test(String(v).trim()) ? null : String(v).trim();
};

async function bitacoraDiaria({ fecha, pdf, resumen, actorId }) {
  return segura('bitácora diaria', async () => {
    const para = destinoBitacora();
    if (!para) return 0;
    const quien = await nombreDe(actorId);
    const r = resumen || { total: 0, conteo: {}, cambios: [] };
    const r0 = (n) => Number(n) || 0;
    const resp = await sendTemplated({
      to: para,
      subject: `Bitácora diaria de consultas — ${fechaLarga(fecha)}`,
      etiqueta: 'Bitácora diaria',
      titulo: `Bitácora del ${fechaLarga(fecha)}`,
      resumen: `${r0(r.total)} procesos revisados, ${r0(r.cambios?.length)} con cambios`,
      parrafos: ['Adjunto está el PDF de la bitácora diaria de consultas externas, con la constancia de la revisión de los procesos en seguimiento.'],
      datos: [
        ['Fecha de la bitácora', fechaLarga(fecha)],
        ['Procesos revisados', r0(r.total)],
        ['Con actuación nueva', r0(r.conteo?.actuacion_nueva)],
        ['Con término corriendo', r0(r.conteo?.termino_corriendo)],
        ['Sin movimiento', r0(r.conteo?.sin_movimiento)],
        ['Generada por', quien],
        ['Generada el', fechaHoraBogota(new Date())],
      ],
      boton: { texto: 'Abrir la consulta diaria', url: `${frontUrl()}/consultas` },
      adjuntos: [{ filename: `bitacora-diaria-${fecha}.pdf`, content: Buffer.from(pdf).toString('base64'), content_type: 'application/pdf' }],
    });
    console.log(`[CORREO] bitácora del ${fecha}: ${resp?.skipped ? 'no se envió (falta RESEND_API_KEY)' : `enviada a ${para}`}.`);
    return resp?.skipped ? 0 : 1;
  });
}

// ── 8. Tarea finalizada que se asigna a un revisor par ───────────────────────
// La plantilla ya está lista; todavía no se dispara desde ningún lugar porque en el sistema no existe
// el paso de "asignar un revisor par" (ver el resumen de entrega).
async function tareaRevisorPar(tareaRow, idRevisor, actorId) {
  return segura('revisor par', async () => {
    if (!eventoActivo('revisor_par')) return 0;
    const t = await tareas.findById(Number(tareaRow.id));
    if (!t) return 0;
    const dest = await resolverDestinatarios([idRevisor], { excluir: actorId });
    const quien = await nombreDe(actorId);
    const autor = t.nombre_asignado;
    return enviarA(dest, (d) => ({
      subject: `Te asignaron a revisar una tarea finalizada: ${t.titulo}`,
      etiqueta: 'Revisión entre pares',
      titulo: 'Tienes una tarea para revisar',
      resumen: `${t.titulo} — finalizada por ${autor || 'un colega'}`,
      saludo: saludoA(d.nombre),
      parrafos: [`${quien ? `${quien} te` : 'Te'} asignó como revisor de una tarea que ya fue finalizada. Revisa el trabajo y deja tus observaciones.`],
      datos: datosDeTarea(t, [['Finalizada por', autor], ['Finalizada el', fechaHoraBogota(t.fecha_completado)]]),
      boton: enlaceTareas(),
    }));
  });
}

module.exports = {
  expedienteCreado, tareaAsignada, tareaCambioEstado, tareaFinalizada,
  consultaExterna, avisarTareasPorVencer, tareaRevisorPar, kanbanMovimiento, enviarRecordatorios, bitacoraDiaria,
  // para pruebas
  fechaLarga, cuandoVence, eventoActivo,
};
