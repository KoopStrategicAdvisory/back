'use strict';
const { soloPropietario, deColumna } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    // No se elimina una columna con tarjetas: quedarian sin lugar donde estar.
    const tarjetas = await kanban.contarPosicionesActivas(Number(req.params.id));
    if (tarjetas > 0) {
      throw new AppError(409, `Esta columna tiene ${tarjetas} tarjeta${tarjetas === 1 ? '' : 's'}. Muévelas a otra columna antes de eliminarla.`);
    }
    const row = await kanban.softDeleteColumna(Number(req.params.id), req.user.sub);
    if (!row) throw new AppError(404, 'Columna no encontrada.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: [authenticate, soloPropietario(deColumna)], handler };
