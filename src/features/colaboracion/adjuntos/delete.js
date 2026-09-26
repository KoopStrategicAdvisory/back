'use strict';
const { authenticate } = require('../../../middleware/auth');
const { isClientOnly, assertOwnCliente } = require('../../../middleware/clientScope');
const AppError = require('../../../errors/AppError');
const { colaboracion, tareas, expedientes } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (isClientOnly(req)) {
      const adjunto = await colaboracion.findAdjuntoById(id);
      const tarea = adjunto?.id_tarea ? await tareas.findById(adjunto.id_tarea) : null;
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
    const row = await colaboracion.softDeleteAdjunto(id, req.user.sub);
    if (!row) throw new AppError(404, 'Adjunto no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: [authenticate], handler };
