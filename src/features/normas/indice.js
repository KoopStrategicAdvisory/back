'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { normas } = require('../../repositories');

// GET /api/normas/:codigo/indice — norma + lista de sus artículos (número y título).
async function handler(req, res, next) {
  try {
    const norma = await normas.obtenerNorma(req.params.codigo);
    if (!norma) throw new AppError(404, 'Norma no encontrada.');
    res.json({ norma, articulos: await normas.indice(req.params.codigo) });
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:codigo/indice', middleware: [authenticate, requireStaff], handler };
