'use strict';
const { query } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { auditoria } = require('../../repositories');

// Vista global de auditoria — solo admin/super_admin (requireRoles('admin')
// ya incluye super_admin, ver middleware/auth.js). Junta la actividad de
// TODOS los expedientes; la de uno solo esta en
// GET /expedientes/:id/actividad, visible para todo el equipo del caso.
async function handler(req, res, next) {
  try {
    const filtros = {
      id_usuario: req.query.id_usuario ? Number(req.query.id_usuario) : undefined,
      id_expediente: req.query.id_expediente ? Number(req.query.id_expediente) : undefined,
      desde: req.query.desde || undefined,
      hasta: req.query.hasta || undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    };
    const [items, total] = await Promise.all([
      auditoria.findAll(filtros),
      auditoria.count(filtros),
    ]);
    res.json({ items, total });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/',
  middleware: [
    authenticate, requireRoles('admin'),
    query('desde').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }),
    query('hasta').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }),
    validate,
  ],
  handler,
};
