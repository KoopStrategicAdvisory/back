'use strict';
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const row = await colaboracion.findComentarioById(Number(req.params.id));
    if (!row) throw new AppError(404, 'Comentario no encontrado.');
    if (!(await permitirEntidad(req, res, row))) return;
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/:id', middleware: [authenticate], handler };
