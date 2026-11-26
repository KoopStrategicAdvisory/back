'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad, permitirAutor } = require('../_acceso');

const rules = [body('contenido').trim().notEmpty().withMessage('El contenido es requerido.')];

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const actual = await colaboracion.findComentarioById(id);
    if (!actual) throw new AppError(404, 'Comentario no encontrado.');
    if (!(await permitirEntidad(req, res, actual))) return;
    if (!permitirAutor(req, res, actual.id_usuario_autor)) return;
    const row = await colaboracion.updateComentario(id, req.body.contenido, req.user.sub);
    if (!row) throw new AppError(404, 'Comentario no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, ...rules, validate],
  handler,
};
