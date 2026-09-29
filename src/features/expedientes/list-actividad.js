'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { auditoria, expedientes } = require('../../repositories');

// Historial de actividad de UN expediente — hoy solo tareas completadas (ver
// repositories/tareas.js), visible para el equipo que ya puede ver ese
// expediente. La vista de admin/super_admin de TODOS los expedientes esta en
// features/auditoria.
async function handler(req, res, next) {
  try {
    const idExpediente = Number(req.params.id);
    const exp = await expedientes.findById(idExpediente);
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;
    const rows = await auditoria.findAll({ id_expediente: idExpediente, limit, offset });
    res.json({ items: rows, total: rows.length });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/:id/actividad',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
