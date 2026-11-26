'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { documentos, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idDocumento = Number(req.params.id);
    const existente = await documentos.findById(idDocumento);
    if (!existente) throw new AppError(404, 'Documento no encontrado.');
    const exp = await expedientes.findById(existente.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    const row = await documentos.update(idDocumento, req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Documento no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
