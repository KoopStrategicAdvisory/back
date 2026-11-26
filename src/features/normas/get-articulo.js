'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { normas } = require('../../repositories');

// GET /api/normas/:codigo/articulos/:numero — un artículo con el anterior y el siguiente.
async function handler(req, res, next) {
  try {
    const art = await normas.articulo(req.params.codigo, req.params.numero);
    if (!art) throw new AppError(404, 'Artículo no encontrado.');
    res.json(art);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/:codigo/articulos/:numero', middleware: [authenticate, requireStaff], handler };
