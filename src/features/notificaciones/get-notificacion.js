'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff, assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { notificaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await notificaciones.findById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Notificación no encontrada.');
    const exp = await expedientes.findById(row.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id', middleware: [authenticate, requireStaff], handler };
