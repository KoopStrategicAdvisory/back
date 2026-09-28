'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { actuaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await actuaciones.findById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Actuación no encontrada.');
    if (isClientOnly(req)) {
      const exp = await expedientes.findById(row.id_expediente);
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
      if (!row.visible_cliente) return res.status(404).json({ message: 'No encontrado.' });
    } else {
      const exp = await expedientes.findById(row.id_expediente);
      if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    }
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id', middleware: [authenticate], handler };
