'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { auditoria, expedientes, actuaciones } = require('../../repositories');

// Historial de actividad de UN expediente, visible para el equipo que ya puede ver ese expediente: lo que se fue
// haciendo, quién y cuándo — las tareas que se completan (auditoría) y las actuaciones y anotaciones que se
// registran (solo lo esencial: tipo y título; el detalle completo está en la Trazabilidad del expediente).
// La vista de admin/super_admin de TODOS los expedientes está en features/auditoria.
function comoActividad(a) {
  return {
    id: `actuacion-${a.id}`,
    tabla: 'actuaciones',
    operacion: 'INSERT',
    id_registro: a.id,
    created_at: a.created_at,
    nombre_usuario: a.nombre_usuario_registra || null,
    datos_despues: {
      evento: 'actuacion',
      titulo: a.titulo,
      tipo: a.nombre_tipo_actuacion || null,
      clase: a.clase_tipo || 'procesal',
      fecha: a.fecha,
      destacada: !!a.destacada,
      es_hito: !!a.es_hito,
    },
  };
}

async function handler(req, res, next) {
  try {
    const idExpediente = Number(req.params.id);
    const exp = await expedientes.findById(idExpediente);
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;
    // Se traen suficientes de cada fuente para poder mezclarlas por fecha y recién después paginar.
    const tope = offset + limit;
    const [deAuditoria, deActuaciones] = await Promise.all([
      auditoria.findAll({ id_expediente: idExpediente, limit: tope, offset: 0 }),
      actuaciones.findAll({ id_expediente: idExpediente, limit: tope, offset: 0 }),
    ]);
    const todos = [...deAuditoria, ...deActuaciones.map(comoActividad)]
      .sort((x, y) => new Date(y.created_at) - new Date(x.created_at));
    const items = todos.slice(offset, offset + limit);
    res.json({ items, total: items.length });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/:id/actividad',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
