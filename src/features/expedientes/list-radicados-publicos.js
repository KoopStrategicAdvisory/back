'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { radicadosPublicos, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idExpediente = Number(req.params.id);
    const exp = await expedientes.findById(idExpediente);
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const rows = await radicadosPublicos.findByExpediente(idExpediente);
    res.json({ items: rows, total: rows.length });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/:id/radicados-publicos',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
