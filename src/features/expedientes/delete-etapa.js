'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const exp = await expedientes.findById(Number(req.params.id));
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    // La etapa tiene que ser de ESTE expediente: sin esta comprobacion se podia
    // borrar la etapa de un expediente ajeno poniendo su id en la URL.
    const etapa = await expedientes.findEtapaById(Number(req.params.etapaId));
    if (!etapa || Number(etapa.id_expediente) !== Number(exp.id)) throw new AppError(404, 'Etapa no encontrada.');
    const row = await expedientes.softDeleteEtapa(Number(req.params.etapaId), req.user.sub);
    if (!row) throw new AppError(404, 'Etapa no encontrada.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id/etapas/:etapaId',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
