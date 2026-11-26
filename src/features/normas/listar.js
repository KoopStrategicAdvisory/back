'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const { normas } = require('../../repositories');

// GET /api/normas — las normas disponibles en la biblioteca (solo el equipo).
async function handler(req, res, next) {
  try { res.json({ items: await normas.listar() }); } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/', middleware: [authenticate, requireStaff], handler };
