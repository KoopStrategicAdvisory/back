'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const existing = await expedientes.findById(id);
    if (!existing) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, existing.id_usuario)) return;
    const row = await expedientes.softDelete(id, req.user.sub);
    if (!row) throw new AppError(404, 'Expediente no encontrado.');
    // Va a la papelera igual que un documento: queda inactivo con fecha_eliminacion.
    // Pasados PAPELERA_DIAS dias, la purga diaria (services/papelera.js) borra de S3
    // cada archivo de sus documentos, uno por uno con su key exacta (no la carpeta
    // completa por prefijo, para no llevarse nada que la base no conozca).
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
