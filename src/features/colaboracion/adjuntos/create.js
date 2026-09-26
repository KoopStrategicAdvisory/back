'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const { isClientOnly, assertOwnCliente } = require('../../../middleware/clientScope');
const validate = require('../../../middleware/validate');
const { colaboracion, tareas, expedientes } = require('../../../repositories');

const rules = [
  body('tipo_entidad').notEmpty().withMessage('tipo_entidad requerido.'),
  body('nombre_archivo').trim().notEmpty().withMessage('El nombre de archivo es requerido.'),
];

async function handler(req, res, next) {
  try {
    if (req.body.tipo_entidad === 'tarea' && isClientOnly(req)) {
      const tarea = req.body.id_tarea ? await tareas.findById(Number(req.body.id_tarea)) : null;
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
    const row = await colaboracion.createAdjunto(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}
module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, ...rules, validate],
  handler,
};
