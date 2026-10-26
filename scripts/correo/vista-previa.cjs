'use strict';
/**
 * Genera una vista previa en HTML de cada correo automático, para revisarlos en el navegador sin enviar nada.
 *   node scripts/correo/vista-previa.cjs      ->  reports/correos/index.html (+ un archivo por correo)
 *
 * Usa el MISMO código que envía los correos reales (notificacionesCorreo.js + email.js); lo único simulado
 * son los datos (un expediente y una tarea de ejemplo) y el envío a Resend. No toca bases de datos ni S3.
 */
const fs = require('fs');
const path = require('path');

const SALIDA = path.join(__dirname, '..', '..', 'reports', 'correos');
fs.mkdirSync(SALIDA, { recursive: true });

// ── Datos de ejemplo (inventados) ────────────────────────────────────────────
const U = {
  1: { id: 1, nombre: 'Ana Gómez', email: 'ana@ejemplo.test', active: true },
  2: { id: 2, nombre: 'Beto Ruiz', email: 'beto@ejemplo.test', active: true },
};
const EXP = {
  id: 10, numero_de_expediente: 'KOOP-2026-12', numero_radicado_despacho: '11001310502420260009800', id_cliente: 5, id_usuario: 1,
  nombre_cliente: 'Carlos Pérez', nombre_tipo_proceso: 'Proceso Laboral', nombre_subtipo_proceso: 'Ordinario',
  nombre_tipo_pretension: 'Reintegro por estabilidad reforzada', calidad_usuario: 'Demandante',
  juzgado_o_autoridad_que_conoce: 'Juzgado 24 Laboral del Circuito de Bogotá', nombre_usuario: 'Ana Gómez',
};
const TAREA = {
  id: 20, titulo: 'Preparar alegatos de conclusión', descripcion: 'Revisar el expediente completo y dejar el borrador listo para revisión.',
  id_expediente: 10, numero_de_expediente: 'KOOP-2026-12', nombre_prioridad: 'Alta', nombre_estado_tarea: 'En curso',
  id_usuario_asignado: 2, id_usuario_creador: 1, nombre_asignado: 'Beto Ruiz', fecha_limite: new Date('2026-10-07T00:00:00Z'),
  hora_limite: '15:00:00', fecha_completado: new Date('2026-10-05T18:30:00Z'), checklist_total: 4, checklist_pendientes: 0,
};
const repos = {
  users: { findById: async (id) => U[id] || null },
  avisos: { crear: async () => ({}) },
  kanban: { findColumnaById: async () => ({ nombre: 'En revisión' }) },
  expedientes: { findById: async () => EXP },
  clientes: { findById: async () => ({ id: 5, nombre: 'Carlos Pérez', email: 'carlos@ejemplo.test', portal_email: 'carlos@ejemplo.test', portal_activo: true }) },
  tareas: { findById: async () => ({ ...TAREA }), findPorVencerSinAviso: async () => [{ ...TAREA }], marcarAvisoVencimiento: async () => {} },
  calendario: {
    findRecordatoriosPorAvisar: async () => [{ id: 3, titulo: 'Vence el término para contestar la demanda', descripcion: 'Revisar anexos y radicar antes de las 4:00 p. m. en el juzgado.', fecha: new Date(), hora: '15:00:00', aviso_minutos_antes: 60, id_expediente: 10, numero_de_expediente: 'KOOP-2026-12', nombre_cliente: 'Carlos Pérez', id_usuario_responsable: 1 }],
    marcarAvisoEnviado: async () => ({ id: 3 }), liberarAviso: async () => {},
  },
  radicadosPublicos: { findById: async () => ({ id: 7, id_expediente: 10, numero_radicado: '11001310502420260009800', organismo: 'Consulta de procesos Rama Judicial' }) },
};

// ── Se simulan solo el acceso a datos y el envío (la plantilla y los textos son los reales) ──
const repoPath = require.resolve('../../src/repositories');
require.cache[repoPath] = { id: repoPath, filename: repoPath, loaded: true, exports: repos };

const enviados = [];
process.env.RESEND_API_KEY = 'vista-previa';
// Para la vista previa se encienden todos los eventos (en la plataforma real están apagados por defecto).
process.env.CORREO_EVENTOS = 'expediente_creado,tarea_asignada,tarea_estado,tarea_finalizada,consulta_externa,tarea_por_vencer,revisor_par,recordatorio,tablero';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'https://app.koop.example';
globalThis.fetch = async (url, init) => {
  enviados.push(JSON.parse(init.body));
  return { ok: true, json: async () => ({ id: 'vista-previa' }) };
};

const email = require('../../src/services/email');
const notificar = require('../../src/services/notificacionesCorreo');

(async () => {
  const CASOS = [
    ['01-registro', 'Registro en el sistema', () => email.sendVerificationEmail({ to: 'nuevo@ejemplo.test', nombre: 'Laura Martínez', verifyUrl: 'https://app.koop.example/verify-email?token=abc123', claimed: true })],
    ['02-expediente-creado', 'Creación de un expediente', () => notificar.expedienteCreado(EXP, 1).then(() => {})],
    ['03-tarea-asignada', 'Nueva tarea asignada', () => notificar.tareaAsignada(TAREA, 1)],
    ['04-cambio-estado', 'Cambio de estado en tarea', () => notificar.tareaCambioEstado(TAREA, 'Pendiente', 1)],
    ['05-tarea-finalizada', 'Finalización de una tarea', () => notificar.tareaFinalizada({ ...TAREA, nombre_estado_tarea: 'Completada' }, 2)],
    ['06-consulta-externa', 'Actualización por consultas externas', () => notificar.consultaExterna({ id_radicado_publico: 7, resultado: 'actuacion_nueva', observacion: 'Generado automáticamente (Rama Judicial) — Fecha de actuación: 2026-10-02 — Actuación: Auto fija fecha audiencia — Anotación: AUDIENCIA ART. 77 CPTSS PARA EL 20 DE NOVIEMBRE' }, 999)],
    ['07-tarea-por-vencer', 'Tarea cerca de finalizar', () => notificar.avisarTareasPorVencer()],
    ['09-recordatorio', 'Recordatorio del calendario', () => notificar.enviarRecordatorios()],
    ['08-revisor-par', 'Tarea finalizada asignada a revisor par', () => notificar.tareaRevisorPar({ ...TAREA, nombre_estado_tarea: 'Completada' }, 1, 2)],
  ];

  const indice = [];
  for (const [archivo, titulo, correr] of CASOS) {
    enviados.length = 0;
    await correr();
    const correo = enviados[0];
    if (!correo) { console.log(`(sin correo) ${titulo}`); continue; }
    let html = correo.html;
    for (const a of correo.attachments || []) html = html.split(`cid:${a.content_id}`).join(`data:${a.content_type};base64,${a.content}`);
    fs.writeFileSync(path.join(SALIDA, `${archivo}.html`), html);
    indice.push({ archivo, titulo, asunto: correo.subject, para: correo.to });
    console.log(`${archivo}.html — ${correo.subject}`);
  }
  fs.writeFileSync(path.join(SALIDA, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Correos de KOOP — vista previa</title>
<body style="font-family:Arial,sans-serif;max-width:760px;margin:30px auto;color:#1f2933"><h1>Correos de KOOP — vista previa</h1>
<p>Datos de ejemplo. Así se ve cada aviso automático (los de verdad llevan los datos reales).</p>
<ol>${indice.map((i) => `<li style="margin:10px 0"><a href="${i.archivo}.html"><b>${i.titulo}</b></a><br><small>Asunto: ${i.asunto}</small></li>`).join('')}</ol></body>`);
})().catch((e) => { console.error(e); process.exit(1); });
