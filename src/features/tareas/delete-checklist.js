'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, assertOwnCliente, assertTareaEquipo } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { tareas, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const itemId = Number(req.params.itemId);
    if (isClientOnly(req)) {
      const item = await tareas.findChecklistById(itemId);
      const tarea = item ? await tareas.findById(item.id_tarea) : null;
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
    if (!isClientOnly(req)) {
      const item = await tareas.findChecklistById(itemId);
      const tarea = item ? await tareas.findById(item.id_tarea) : null;
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!tarea) throw new AppError(404, 'Item de checklist no encontrado.');
      if (!assertTareaEquipo(req, res, tarea, exp)) return;
    }
    const row = await tareas.softDeleteChecklistItem(itemId, req.user.sub);
    if (!row) throw new AppError(404, 'Item de checklist no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id/checklist/:itemId',
  middleware: [authenticate],
  handler,
};
