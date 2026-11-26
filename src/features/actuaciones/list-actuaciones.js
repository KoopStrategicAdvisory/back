'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireOwnExpedienteQuery, isClientOnly, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { actuaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { id_expediente, id_expediente_etapa, active = 'true', limit = '50', offset = '0' } = req.query;
    const filters = {
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_expediente_etapa: id_expediente_etapa ? Number(id_expediente_etapa) : undefined,
      active: active !== 'false',
      limit: Number(limit), offset: Number(offset),
      // El cliente solo ve el avance que el equipo decidio compartirle.
      solo_visibles_cliente: isClientOnly(req),
    };
    if (!filters.id_expediente && !isClientOnly(req) && !puedeVerTodosLosExpedientes(req)) {
      filters.id_expediente_in = await expedientes.findIdsByUsuario(Number(req.user.sub));
    }
    const rows = await actuaciones.findAll(filters);
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/',
  middleware: [authenticate, requireOwnExpedienteQuery(expedientes.findById)],
  handler,
};
