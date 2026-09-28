'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { users } = require('../../repositories');

// active=true (por defecto) | false | todos. La pantalla de administrar usuarios
// pide "todos": sin eso los desactivados y los pendientes de activar no
// aparecian nunca y no habia forma de reactivarlos.
async function handler(req, res, next) {
  try {
    const { active = 'true', limit = '50', offset = '0' } = req.query;
    const estado = active === 'todos' ? null : active !== 'false';
    const tope = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 1000);
    const rows = await users.findAll({ active: estado, limit: tope, offset: Math.max(parseInt(offset, 10) || 0, 0) });
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/', middleware: [authenticate, requireRoles('admin')], handler };
