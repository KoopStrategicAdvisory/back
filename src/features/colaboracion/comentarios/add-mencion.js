'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad } = require('../_acceso');

const rules = [body('id_usuario').isInt({ min: 1 }).withMessage('id_usuario requerido.')];

async function handler(req, res, next) {
  try {
    const comentario = await colaboracion.findComentarioById(Number(req.params.id));
    if (!comentario) throw new AppError(404, 'Comentario no encontrado.');
    if (!(await permitirEntidad(req, res, comentario))) return;
    const row = await colaboracion.addMencion(Number(req.params.id), req.body.id_usuario, req.user.sub);
    res.status(201).json(row ?? { message: 'Ya mencionado.' });
  } catch (err) { next(err); }
}
module.exports = {
  method: 'POST', path: '/:id/menciones',
  middleware: [authenticate, ...rules, validate],
  handler,
};
