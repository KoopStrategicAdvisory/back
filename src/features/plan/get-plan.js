'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { estadoDelPlan } = require('../../services/consumoPlan');

// Plan contratado, consumo de almacenamiento y usuarios internos. Lo ve todo el equipo (no el cliente).
async function handler(req, res, next) {
  try {
    res.json(await estadoDelPlan());
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/',
  middleware: [authenticate, requireRoles('admin', 'lawyer', 'contador')],
  handler,
};
