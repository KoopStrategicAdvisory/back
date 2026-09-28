'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { documentos, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const existing = await documentos.findById(id);
    if (!existing) throw new AppError(404, 'Documento no encontrado.');
    const exp = await expedientes.findById(existing.id_expediente);
    if (!assertOwnExpediente(req, res, exp?.id_usuario)) return;
    // Eliminar un documento solo lo marca inactivo: el archivo se CONSERVA en S3 para
    // poder recuperarlo. Antes se borraba el objeto de S3 primero, sin vuelta atras,
    // y son piezas de un proceso judicial.
    const row = await documentos.softDelete(id, req.user.sub);
    if (!row) throw new AppError(404, 'Documento no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
