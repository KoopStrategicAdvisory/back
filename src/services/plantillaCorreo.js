'use strict';
// Plantilla base de los correos de KOOP: la misma identidad del Word "Formato escritos Koop"
// (banda azul con curva naranja y logo arriba, banda invertida abajo, letra Century Gothic).
// Todos los correos se arman con renderCorreo(); lo único que cambia entre uno y otro es el contenido.
//
// Las imágenes viajan DENTRO del correo (adjuntas "en línea", se citan con cid:), así se ven sin
// depender de que la aplicación esté publicada en internet ni de que el lector "descargue imágenes".
const fs = require('fs');
const path = require('path');

const CARPETA_IMAGENES = path.join(__dirname, '..', 'assets', 'correo');
const IMAGENES = {
  encabezado: { archivo: 'encabezado.png', cid: 'koop-encabezado' },
  pie: { archivo: 'pie.png', cid: 'koop-pie' },
};

const COLOR = { azul: '#0d3b57', naranja: '#ef7f45', verde: '#1fa89a', texto: '#1f2933', suave: '#5b6b7a', fondo: '#eef2f5', borde: '#dbe3ea' };
const LETRA = "'Century Gothic', 'Questrial', 'Trebuchet MS', Arial, Helvetica, sans-serif";

let _adjuntos = null;
function adjuntosBase() {
  if (_adjuntos) return _adjuntos;
  _adjuntos = Object.values(IMAGENES).map(({ archivo, cid }) => ({
    filename: archivo,
    content: fs.readFileSync(path.join(CARPETA_IMAGENES, archivo)).toString('base64'),
    content_type: 'image/png',
    content_id: cid,
  }));
  return _adjuntos;
}

// Todo lo que viene de personas (títulos de tareas, nombres, observaciones) se escapa: un título como
// "<b>hola</b>" debe verse tal cual, nunca romper el correo ni colar HTML.
function esc(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Texto con saltos de línea -> párrafos/<br> seguros.
function textoAHtml(texto) {
  return esc(texto).replace(/\r?\n/g, '<br>');
}

/**
 * @param {object} c
 * @param {string} c.titulo        Título grande del correo.
 * @param {string} [c.etiqueta]    Palabra pequeña sobre el título (p. ej. "Nueva tarea").
 * @param {string} [c.saludo]      "Hola Ana,"
 * @param {string[]} [c.parrafos]  Párrafos de texto (se escapan).
 * @param {Array<[string,string]>} [c.datos]  Filas "Etiqueta / valor" en una tarjeta.
 * @param {{texto:string,url:string}} [c.boton]
 * @param {string} [c.nota]        Texto pequeño al final (p. ej. "Si el botón no funciona…").
 * @param {string} [c.resumen]     Texto de vista previa (lo que se ve junto al asunto en la bandeja).
 * @returns {{ html: string, attachments: object[] }}
 */
function renderCorreo({ titulo, etiqueta, saludo, parrafos = [], datos = [], boton, nota, resumen }) {
  const fila = ([k, v]) => `
        <tr>
          <td style="padding:7px 14px 7px 0;font-size:13px;color:${COLOR.suave};vertical-align:top;white-space:nowrap">${esc(k)}</td>
          <td style="padding:7px 0;font-size:14px;color:${COLOR.texto};vertical-align:top;font-weight:600">${esc(v)}</td>
        </tr>`;
  const tarjeta = datos.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 6px;border-left:4px solid ${COLOR.naranja};background:${COLOR.fondo};border-radius:6px">
        <tr><td style="padding:10px 18px">
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%">${datos.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').map(fila).join('')}</table>
        </td></tr>
      </table>`
    : '';
  const botonHtml = boton?.url
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td bgcolor="${COLOR.azul}" style="background:${COLOR.azul};border-radius:8px">
        <a href="${esc(boton.url)}" style="display:inline-block;background-color:${COLOR.azul};border-radius:8px;padding:13px 26px;font-family:${LETRA};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(boton.texto)}</a>
      </td></tr></table>`
    : '';

  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:0;background:${COLOR.fondo};font-family:${LETRA};color:${COLOR.texto}">
  ${resumen ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(resumen)}</div>` : ''}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOR.fondo}"><tr><td align="center" style="padding:24px 10px">
    <table role="presentation" width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background:#ffffff;border-radius:10px;overflow:hidden">
      <tr><td style="line-height:0;font-size:0"><img src="cid:${IMAGENES.encabezado.cid}" width="640" alt="Koop Strategic Advisory" style="display:block;width:100%;max-width:640px;height:auto;border:0"></td></tr>
      <tr><td style="padding:0 40px 8px;font-family:${LETRA}">
        ${etiqueta ? `<div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:${COLOR.naranja};font-weight:700;margin-bottom:6px">${esc(etiqueta)}</div>` : ''}
        <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:${COLOR.azul}">${esc(titulo)}</h1>
        ${saludo ? `<p style="margin:0 0 14px;font-size:15px;line-height:1.6">${esc(saludo)}</p>` : ''}
        ${parrafos.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6">${textoAHtml(p)}</p>`).join('')}
        ${tarjeta}
        ${botonHtml}
        ${nota ? `<p style="margin:18px 0 0;font-size:12.5px;line-height:1.55;color:${COLOR.suave}">${textoAHtml(nota)}</p>` : ''}
      </td></tr>
      <tr><td style="padding:22px 40px 0;font-size:12px;line-height:1.5;color:${COLOR.suave};text-align:center">Koop Strategic Advisory · Este es un mensaje automático de la plataforma de gestión jurídica.</td></tr>
      <tr><td style="line-height:0;font-size:0"><img src="cid:${IMAGENES.pie.cid}" width="640" alt="" style="display:block;width:100%;max-width:640px;height:auto;border:0"></td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { html, attachments: adjuntosBase() };
}

module.exports = { renderCorreo, esc, COLOR };
