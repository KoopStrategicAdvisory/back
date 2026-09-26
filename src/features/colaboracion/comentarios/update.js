'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const { isClientOnly, assertOwnCliente } = require('../../../middleware/clientScope');
const validate = require('../../../middleware/validate');
const AppError = require('../../../errors/AppError');
const { colaboracion, tareas, expedientes } = require('../../../repositories');

const rules = [body('contenido').trim().notEmpty().withMessage('El contenido es requerido.')];

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (isClientOnly(req)) {
      const comentario = await colaboracion.findComentarioById(id);
      const tarea = comentario?.id_tarea ? await tareas.findById(comentario.id_tarea) : null;
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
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
