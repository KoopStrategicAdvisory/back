'use strict';
const { authenticate } = require('../../middleware/auth');
const { avisos } = require('../../repositories');

async function handler(req, res, next) {
  try {
    res.json({ marcados: await avisos.marcarTodosLeidos(Number(req.user.sub)) });
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/leer-todos', middleware: [authenticate], handler };
