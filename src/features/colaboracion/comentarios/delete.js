'use strict';
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad, permitirAutor } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const actual = await colaboracion.findComentarioById(id);
    if (!actual) throw new AppError(404, 'Comentario no encontrado.');
    if (!(await permitirEntidad(req, res, actual))) return;
    if (!permitirAutor(req, res, actual.id_usuario_autor)) return;
    const row = await colaboracion.softDeleteComentario(id, req.user.sub);
    if (!row) throw new AppError(404, 'Comentario no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: [authenticate], handler };
