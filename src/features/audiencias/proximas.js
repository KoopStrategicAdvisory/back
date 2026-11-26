'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { audiencias, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    let rows = await audiencias.findProximas(Number(req.query.dias ?? 30));
    // Cada abogado ve solo las audiencias de sus expedientes.
    if (!puedeVerTodosLosExpedientes(req)) {
      const propios = (await expedientes.findIdsByUsuario(Number(req.user.sub))).map(Number);
      rows = rows.filter((a) => propios.includes(Number(a.id_expediente)));
    }
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/proximas', middleware: [authenticate, requireStaff], handler };
