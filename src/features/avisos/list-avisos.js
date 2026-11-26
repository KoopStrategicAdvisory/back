'use strict';
const { authenticate } = require('../../middleware/auth');
const { avisos } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const yo = Number(req.user.sub);
    const [items, sin_leer] = await Promise.all([avisos.listar(yo, { limite: req.query.limit }), avisos.contarSinLeer(yo)]);
    res.json({ items, sin_leer });
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/', middleware: [authenticate], handler };
