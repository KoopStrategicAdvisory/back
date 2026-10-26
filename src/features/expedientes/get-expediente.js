'use strict';
const { authenticate } = require('../../middleware/auth');
const { assertOwnCliente, assertOwnExpediente, isClientOnly } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await expedientes.findById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnCliente(req, res, row.id_cliente)) return;
    if (!assertOwnExpediente(req, res, row.id_usuario)) return;
    if (isClientOnly(req)) {
      const { total_pdfs, total_folios, pdfs_sin_contar, ...resto } = row;
      return res.json(resto);
    }
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id', middleware: [authenticate], handler };
