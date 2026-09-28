'use strict';
const AppError = require('../../../errors/AppError');
const { financiero } = require('../../../repositories');
const { soloLectura, permitirExpediente } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const row = await financiero.findHonorarioById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Honorario no encontrado.');
    if (!(await permitirExpediente(req, res, row.id_expediente))) return;
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/:id', middleware: soloLectura, handler };
