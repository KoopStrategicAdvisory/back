'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { users } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const idUsuario = Number(req.params.id);
    if (idUsuario === Number(req.user.sub)) {
      return res.status(403).json({ message: 'No puedes modificar tus propios roles.' });
    }
    const row = await users.removeRole(idUsuario, Number(req.params.rolId), req.user.sub);
    if (!row) throw new AppError(404, 'Rol no asignado al usuario.');
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = {
  method: 'DELETE', path: '/:id/roles/:rolId',
  middleware: [authenticate, requireRoles('admin')],
  handler,
};
