'use strict';
const crypto = require('crypto');

// Cliente mínimo de Mercado Pago (API REST, sin SDK) para Suscripciones con cobro mensual
// automático ("preapproval"). Las pruebas lo simulan siempre (jest.mock) — nunca llaman a la API real.
const API = process.env.MP_API_URL || 'https://api.mercadopago.com';

function configurado() {
  return Boolean(process.env.MP_ACCESS_TOKEN);
}

async function llamar(metodo, ruta, cuerpo) {
  const res = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Mercado Pago respondió ${res.status}: ${datos.message || datos.error || 'error'}`);
    err.status = res.status;
    err.detalle = datos;
    throw err;
  }
  return datos;
}

// Crea la suscripción mensual. Devuelve { id, init_point, status, next_payment_date }.
// init_point es la página de Mercado Pago a la que se redirige al usuario para pagar.
function crearSuscripcion({ motivo, referencia, email, monto, moneda = 'COP', urlRegreso }) {
  return llamar('POST', '/preapproval', {
    reason: motivo,
    external_reference: referencia,
    payer_email: email,
    back_url: urlRegreso,
    status: 'pending',
    auto_recurring: {
      frequency: 1,
      frequency_type: 'months',
      transaction_amount: monto,
      currency_id: moneda,
    },
  });
}

const obtenerSuscripcion = (id) => llamar('GET', `/preapproval/${encodeURIComponent(id)}`);
const cancelarSuscripcion = (id) => llamar('PUT', `/preapproval/${encodeURIComponent(id)}`, { status: 'cancelled' });
const obtenerCobro = (id) => llamar('GET', `/authorized_payments/${encodeURIComponent(id)}`);

// Valida la firma del webhook (cabecera x-signature: "ts=...,v1=..."), según la documentación de
// Mercado Pago: HMAC-SHA256 de "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" con la clave secreta.
function firmaValida({ firma, idSolicitud, idDato }) {
  const secreto = process.env.MP_WEBHOOK_SECRET;
  if (!secreto || !firma) return false;
  const partes = Object.fromEntries(String(firma).split(',').map((p) => p.trim().split('=')));
  if (!partes.ts || !partes.v1) return false;
  let manifiesto = '';
  if (idDato) manifiesto += `id:${String(idDato).toLowerCase()};`;
  if (idSolicitud) manifiesto += `request-id:${idSolicitud};`;
  manifiesto += `ts:${partes.ts};`;
  const esperado = crypto.createHmac('sha256', secreto).update(manifiesto).digest('hex');
  const a = Buffer.from(esperado);
  const b = Buffer.from(String(partes.v1));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  configurado, crearSuscripcion, obtenerSuscripcion, cancelarSuscripcion, obtenerCobro, firmaValida,
};
