'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { radicadosPublicos, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const exp = await expedientes.findById(Number(req.params.id));
    if (!exp) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, exp.id_usuario)) return;
    // El radicado tiene que ser de este expediente (antes no se validaba nada).
    const rad = await radicadosPublicos.findById(Number(req.params.radId));
    if (!rad || Number(rad.id_expediente) !== Number(exp.id)) {
      return res.status(404).json({ message: 'Radicado no encontrado.' });
    }
    const row = await radicadosPublicos.softDelete(Number(req.params.radId), req.user.sub);
    if (!row) return res.status(404).json({ message: 'Radicado no encontrado.' });
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id/radicados-publicos/:radId',
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
