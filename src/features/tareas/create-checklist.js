'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertTareaEquipo } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const { tareas, expedientes } = require('../../repositories');

const rules = [body('titulo').trim().notEmpty().withMessage('El título es requerido.')];

async function handler(req, res, next) {
  try {
    const idTarea = Number(req.params.id);
    if (isClientOnly(req)) {
      const tarea = await tareas.findById(idTarea);
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
    if (!isClientOnly(req)) {
      const tarea = await tareas.findById(idTarea);
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!tarea || !assertTareaEquipo(req, res, tarea, exp)) { if (!tarea && !res.headersSent) res.status(404).json({ message: 'No encontrado.' }); return; }
    }
    const row = await tareas.createChecklistItem(
      { ...req.body, id_tarea: idTarea },
      req.user.sub
    );
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/:id/checklist',
  middleware: [authenticate, ...rules, validate],
  handler,
};
