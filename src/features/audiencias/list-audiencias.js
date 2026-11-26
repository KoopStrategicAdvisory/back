'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireOwnExpedienteQuery, isClientOnly, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { audiencias, expedientes } = require('../../repositories');
const { paraCliente } = require('./_cliente');

async function handler(req, res, next) {
  try {
    const { id_expediente, id_usuario_responsable, fecha_desde, fecha_hasta, active = 'true', limit = '50', offset = '0' } = req.query;
    const filters = {
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_usuario_responsable: id_usuario_responsable ? Number(id_usuario_responsable) : undefined,
      fecha_desde: fecha_desde || undefined,
      fecha_hasta: fecha_hasta || undefined,
      active: active !== 'false', limit: Number(limit), offset: Number(offset),
    };
    if (!filters.id_expediente && !isClientOnly(req) && !puedeVerTodosLosExpedientes(req)) {
      filters.id_expediente_in = await expedientes.findIdsByUsuario(Number(req.user.sub));
    }
    const rows = await audiencias.findAll(filters);
    res.json(isClientOnly(req) ? rows.map(paraCliente) : rows);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/',
  middleware: [authenticate, requireOwnExpedienteQuery(expedientes.findById)],
  handler,
};
