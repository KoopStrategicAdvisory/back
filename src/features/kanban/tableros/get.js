'use strict';
const { conAcceso, deTablero } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    const row = await kanban.findTableroById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Tablero no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/:id', middleware: [authenticate, conAcceso(deTablero)], handler };
