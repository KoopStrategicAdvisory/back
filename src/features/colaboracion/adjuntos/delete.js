'use strict';
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad, permitirAutor } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const actual = await colaboracion.findAdjuntoById(id);
    if (!actual) throw new AppError(404, 'Adjunto no encontrado.');
    if (!(await permitirEntidad(req, res, actual))) return;
    if (!permitirAutor(req, res, actual.id_usuario_subio)) return;
    const row = await colaboracion.softDeleteAdjunto(id, req.user.sub);
    if (!row) throw new AppError(404, 'Adjunto no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: [authenticate], handler };
