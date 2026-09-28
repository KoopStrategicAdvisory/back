'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { audiencias, expedientes } = require('../../repositories');
const { paraCliente } = require('./_cliente');

async function handler(req, res, next) {
  try {
    const row = await audiencias.findById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Audiencia no encontrada.');
    if (isClientOnly(req)) {
      const exp = await expedientes.findById(row.id_expediente);
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    } else {
      const exp = await expedientes.findById(row.id_expediente);
      if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    }
    res.json(isClientOnly(req) ? paraCliente(row) : row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id', middleware: [authenticate], handler };
