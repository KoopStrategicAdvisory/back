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
    const row = await financiero.softDeleteHonorario(id, req.user.sub);
    if (!row) throw new AppError(404, 'Honorario no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: conEscritura, handler };
