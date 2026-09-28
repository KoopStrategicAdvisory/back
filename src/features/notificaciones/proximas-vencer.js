'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { notificaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const opciones = {};
    if (!puedeVerTodosLosExpedientes(req)) {
      opciones.id_expediente_in = await expedientes.findIdsByUsuario(Number(req.user.sub));
    }
    const rows = await notificaciones.findProximasVencer(Number(req.query.dias ?? 7), opciones);
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/proximas-vencer', middleware: [authenticate, requireStaff], handler };
