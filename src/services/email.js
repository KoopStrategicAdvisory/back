'use strict';

// Envio de correos transaccionales via la API HTTP de Resend (sin dependencia
// npm adicional: es un solo POST). Antes no habia ningun servicio de email en
// el proyecto — forgot-password.js, por ejemplo, solo hacia console.log del
// token en vez de enviarlo.

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || 'Koop Strategic Advisory <onboarding@resend.dev>';
// Modo de pruebas: mientras el dominio de Koop no esté verificado en Resend, el remitente de pruebas solo puede
// entregar a la cuenta dueña (Resend responde 403 con cualquier otro destinatario). Con EMAIL_REDIRIGIR_A=<correo>
// TODOS los correos se mandan a esa dirección, con el destinatario real escrito en una franja dentro del correo, y nada sale a
// clientes ni colegas. Cuando se verifique el dominio, se borra esa variable del .env.
const EMAIL_REDIRIGIR_A = () => String(process.env.EMAIL_REDIRIGIR_A || '').trim();

const { renderCorreo } = require('./plantillaCorreo');

// `attachments` lleva las imágenes del encabezado y el pie (ver plantillaCorreo.js).
async function sendEmail({ to, subject, html, attachments, headers }) {
  const redirigir = EMAIL_REDIRIGIR_A();
  if (redirigir) {
    const original = Array.isArray(to) ? to.join(', ') : to;
    // El asunto se deja LIMPIO (en la notificación del celular solo se alcanza a leer el principio). A quién iba
    // dirigido de verdad se dice dentro del correo, en una franja arriba.
    if (String(original).trim().toLowerCase() !== redirigir.toLowerCase()) {
      const franja = `<div style="background:#fff4d6;color:#5a4300;border-bottom:1px solid #e6c875;padding:8px 14px;font:13px Arial,sans-serif;text-align:center">Modo de pruebas: este correo iba dirigido a <b>${String(original).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</b></div>`;
      html = /<body[^>]*>/i.test(html) ? html.replace(/(<body[^>]*>)/i, (m) => `${m}${franja}`) : franja + html;
    }
    to = redirigir;
  }
  if (!RESEND_API_KEY) {
    console.warn('[email] RESEND_API_KEY no configurada — no se envio el correo a', to);
    return { skipped: true };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: EMAIL_FROM, to, subject, html, ...(attachments?.length ? { attachments } : {}), ...(headers ? { headers } : {}) }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Resend respondio ${res.status}: ${text}`);
  }
  return res.json();
}

// Arma el correo con la plantilla de KOOP y lo envía por el mismo servicio (Resend).
// `prioridad: true` marca el correo como urgente (X-Priority / Importance): algunos programas de correo lo destacan.
// `adjuntos` (opcional): archivos propios del correo, p. ej. [{ filename, content: <base64>, content_type }].
async function sendTemplated({ to, subject, prioridad, adjuntos, ...contenido }) {
  const { html, attachments } = renderCorreo(contenido);
  const headers = prioridad ? { 'X-Priority': '1', Importance: 'high', Priority: 'urgent' } : undefined;
  return sendEmail({ to, subject, html, attachments: [...attachments, ...(adjuntos || [])], headers });
}

async function sendVerificationEmail({ to, nombre, verifyUrl, claimed }) {
  return sendTemplated({
    to,
    subject: 'Confirma tu cuenta — Koop Strategic Advisory',
    etiqueta: 'Registro en la plataforma',
    titulo: 'Confirma tu cuenta',
    resumen: 'Confirma tu correo para activar tu cuenta en Koop Strategic Advisory.',
    saludo: `Hola ${nombre || ''},`.replace(' ,', ','),
    parrafos: [
      'Gracias por registrarte en el portal de Koop Strategic Advisory.',
      ...(claimed ? ['Encontramos un expediente ya registrado a tu nombre en nuestra firma y lo vinculamos a esta cuenta.'] : []),
      'Confirma tu correo para activar tu cuenta:',
    ],
    boton: { texto: 'Confirmar mi cuenta', url: verifyUrl },
    nota: `Si el botón no funciona, copia y pega este enlace en tu navegador:
${verifyUrl}`,
  });
}

async function sendPasswordResetEmail({ to, resetUrl }) {
  return sendTemplated({
    to,
    subject: 'Restablecer contraseña — Koop Strategic Advisory',
    etiqueta: 'Seguridad de tu cuenta',
    titulo: 'Restablecer contraseña',
    parrafos: ['Recibimos una solicitud para restablecer tu contraseña.'],
    boton: { texto: 'Restablecer contraseña', url: resetUrl },
    nota: 'Si no solicitaste esto, ignora este correo. El enlace vence en 1 hora.',
  });
}

module.exports = { sendEmail, sendTemplated, sendVerificationEmail, sendPasswordResetEmail };
