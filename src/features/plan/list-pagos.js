'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { planes: repo } = require('../../repositories');

// Historial de cobros mensuales del plan (lo que Mercado Pago ha reportado).
async function handler(req, res, next) {
  try {
    res.json({ items: await repo.listarPagos({ limit: 100 }) });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/pagos',
  middleware: [authenticate, requireRoles('admin', 'contador')],
  handler,
};
