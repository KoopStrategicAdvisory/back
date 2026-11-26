'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff, STAFF_ROLES } = require('../../middleware/clientScope');
const { users } = require('../../repositories');

// Las personas del equipo, para elegir a quien asignarle una tarea. Lo puede
// pedir cualquiera del equipo: antes el selector usaba GET /users, que es solo
// de administradores, asi que un abogado veia la lista vacia sin ningun aviso.
async function handler(req, res, next) {
  try {
    res.json(await users.findEquipo([...STAFF_ROLES]));
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/equipo', middleware: [authenticate, requireStaff], handler };
