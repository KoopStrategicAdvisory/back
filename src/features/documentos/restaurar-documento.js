'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { documentos, expedientes } = require('../../repositories');

// Saca un documento de la papelera (ver services/papelera.js). Funciona
// mientras su archivo siga en S3; una vez purgado ya no hay que recuperar.
async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const existing = await documentos.findById(id);
    if (!existing) throw new AppError(404, 'Documento no encontrado.');
    const exp = await expedientes.findById(existing.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    if (existing.fecha_purga) {
      throw new AppError(409, 'El archivo de este documento ya se borró definitivamente; no se puede restaurar.');
    }
    if (existing.active) return res.json(existing);
    const row = await documentos.restaurar(id, req.user.sub);
    if (!row) throw new AppError(409, 'El archivo de este documento ya se borró definitivamente; no se puede restaurar.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/:id/restaurar',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
