'use strict';
const { authenticate } = require('../../middleware/auth');
const { esStaff, isClientOnly, assertOwnCliente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { clientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await clientes.findById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Cliente no encontrado.');
    // Un cliente del portal solo puede ver su propia ficha (404 si es de otro);
    // una cuenta sin ningun rol no ve fichas.
    if (!esStaff(req)) {
      if (!isClientOnly(req)) return res.status(403).json({ message: 'No autorizado.' });
      if (!assertOwnCliente(req, res, row.id)) return;
    }
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id', middleware: [authenticate], handler };
