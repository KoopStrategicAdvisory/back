'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertTareaEquipo } = require('../../middleware/clientScope');
const { tareas, expedientes } = require('../../repositories');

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
    const rows = await tareas.findChecklist(idTarea, { active: req.query.active !== 'false' });
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:id/checklist', middleware: [authenticate], handler };
