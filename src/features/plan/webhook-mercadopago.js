'use strict';
const mp = require('../../services/mercadoPago');
const { sincronizarSuscripcion, registrarCobro } = require('../../services/cobroPlan');
const { registrar } = require('../../services/metricasNegocio');

// Aviso automático de Mercado Pago (se configura en "Tus integraciones > Webhooks", eventos de
// "Planes y suscripciones", apuntando a <BACKEND_PUBLIC_URL>/api/plan/webhook/mercadopago).
// No lleva sesión: la seguridad es la firma x-signature con MP_WEBHOOK_SECRET, y además nunca se
// confía en el cuerpo: se vuelve a consultar el dato a la API de Mercado Pago.
async function handler(req, res) {
  const tipo = req.query.type || req.query.topic || req.body?.type || req.body?.topic;
  const idDato = req.query['data.id'] || req.body?.data?.id || req.query.id;

  if (!mp.firmaValida({ firma: req.headers['x-signature'], idSolicitud: req.headers['x-request-id'], idDato })) {
    registrar.webhook(tipo, 'firma_invalida');
    return res.status(401).json({ message: 'Firma inválida.' });
  }
  try {
    if (tipo === 'subscription_preapproval' || tipo === 'preapproval') await sincronizarSuscripcion(idDato);
    else if (tipo === 'subscription_authorized_payment' || tipo === 'authorized_payment') await registrarCobro(idDato);
    // Otros tipos se ignoran. Siempre 200 para que Mercado Pago no reintente sin fin.
    registrar.webhook(tipo, 'ok');
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[plan] Error procesando webhook de Mercado Pago:', err.message);
    registrar.webhook(tipo, 'error');
    // 500: Mercado Pago reintentará más tarde.
    res.status(500).json({ message: 'Error procesando el aviso.' });
  }
}

module.exports = { method: 'POST', path: '/webhook/mercadopago', middleware: [], handler };
