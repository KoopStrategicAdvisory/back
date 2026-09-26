'use strict';
const { authenticate } = require('../../../middleware/auth');
const { isClientOnly, assertOwnCliente } = require('../../../middleware/clientScope');
const { colaboracion, tareas, expedientes } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    const { tipo_entidad, id_tarea, id_expediente_etapa, id_comentario, active = 'true' } = req.query;
    const idTarea = id_tarea ? Number(id_tarea) : undefined;
    if (idTarea && isClientOnly(req)) {
      const tarea = await tareas.findById(idTarea);
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!assertOwnCliente(req, res, exp?.id_cliente)) return;
    }
    const rows = await colaboracion.findAdjuntos({
      tipo_entidad,
      id_tarea: idTarea,
      id_expediente_etapa: id_expediente_etapa ? Number(id_expediente_etapa) : undefined,
      id_comentario: id_comentario ? Number(id_comentario) : undefined,
      active: active !== 'false',
    });
    res.json(rows);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/', middleware: [authenticate], handler };
