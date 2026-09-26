'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, clienteIdOf } = require('../../middleware/clientScope');
const { tareas } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const dias = Number(req.query.dias ?? 7);
    if (isClientOnly(req)) {
      const idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
      const rows = await tareas.findProximasVencer(dias, idCliente);
      return res.json(rows);
    }
    const rows = await tareas.findProximasVencer(dias);
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/proximas-vencer', middleware: [authenticate], handler };
