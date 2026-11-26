'use strict';
const AppError = require('../../../errors/AppError');
const { financiero } = require('../../../repositories');
const { conEscritura, permitirExpediente } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const actual = await financiero.findHonorarioById(id);
    if (!actual) throw new AppError(404, 'Honorario no encontrado.');
    if (!(await permitirExpediente(req, res, actual.id_expediente))) return;
    const row = await financiero.updateHonorario(id, req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Honorario no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id', middleware: conEscritura, handler };
