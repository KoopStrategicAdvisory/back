'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { audiencias, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idAudiencia = Number(req.params.id);
    const existente = await audiencias.findById(idAudiencia);
    if (!existente) throw new AppError(404, 'Audiencia no encontrada.');
    const exp = await expedientes.findById(existente.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    const row = await audiencias.update(idAudiencia, req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Audiencia no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
