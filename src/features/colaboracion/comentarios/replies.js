'use strict';
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { colaboracion } = require('../../../repositories');
const { permitirEntidad } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const padre = await colaboracion.findComentarioById(Number(req.params.id));
    if (!padre) throw new AppError(404, 'Comentario no encontrado.');
    if (!(await permitirEntidad(req, res, padre))) return;
    const rows = await colaboracion.findReplies(padre.id, { active: req.query.active !== 'false' });
    res.json(rows);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/:id/replies', middleware: [authenticate], handler };
