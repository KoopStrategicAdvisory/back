'use strict';
const { authenticate } = require('../../../middleware/auth');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const { tipo_entidad, id_tarea, id_expediente_etapa, active = 'true' } = req.query;
    const idTarea = id_tarea ? Number(id_tarea) : undefined;
    const idEtapa = id_expediente_etapa ? Number(id_expediente_etapa) : undefined;
    if (!(await permitirEntidad(req, res, { id_tarea: idTarea, id_expediente_etapa: idEtapa }))) return;
    const rows = await colaboracion.findComentarios({
      tipo_entidad, id_tarea: idTarea, id_expediente_etapa: idEtapa, active: active !== 'false',
    });
    res.json(rows);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/', middleware: [authenticate], handler };
