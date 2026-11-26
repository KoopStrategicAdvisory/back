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
    // Eliminar manda el documento a la papelera: queda inactivo con su fecha de
    // eliminacion y se puede restaurar (POST /:id/restaurar). El archivo de S3 lo
    // borra la purga diaria pasados PAPELERA_DIAS dias (services/papelera.js), no
    // este clic: son piezas de un proceso judicial y un error no debe ser definitivo.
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
