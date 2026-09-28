'use strict';
const { soloPropietario, deColumna } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    const row = await kanban.updateColumna(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Columna no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id', middleware: [authenticate, soloPropietario(deColumna)], handler };
