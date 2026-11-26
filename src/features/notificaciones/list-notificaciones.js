'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff, requireOwnExpedienteQuery, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { notificaciones, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { id_expediente, active = 'true', limit = '50', offset = '0' } = req.query;
    const filters = {
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      active: active !== 'false', limit: Number(limit), offset: Number(offset),
    };
    // Sin id_expediente puntual, quien no ve todos los expedientes queda
    // acotado a los suyos (igual que tareas y audiencias).
    if (!filters.id_expediente && !puedeVerTodosLosExpedientes(req)) {
      filters.id_expediente_in = await expedientes.findIdsByUsuario(Number(req.user.sub));
    }
    res.json(await notificaciones.findAll(filters));
  } catch (err) { next(err); }
}

// Las notificaciones judiciales y sus terminos son trabajo interno: solo el
// equipo, y cada abogado solo las de sus expedientes.
module.exports = {
  method: 'GET', path: '/',
  middleware: [authenticate, requireStaff, requireOwnExpedienteQuery(expedientes.findById)],
  handler,
};
