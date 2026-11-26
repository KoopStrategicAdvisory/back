'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { users, planes } = require('../../repositories');
const { assertCupoUsuarioInterno } = require('../../services/consumoPlan');

async function handler(req, res, next) {
  try {
    // Reactivar a alguien del equipo ocupa un cupo del plan.
    if (req.body?.active === true || req.body?.active === 'true') {
      const actual = await users.findById(Number(req.params.id));
      if (actual && actual.active === false && (await planes.esUsuarioInterno(actual.id))) {
        await assertCupoUsuarioInterno();
      }
    }
    const row = await users.update(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Usuario no encontrado.');
    const { password_hash, password_reset_token, email_verification_token, ...safe } = row;
    res.json(safe);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin')],
  handler,
};
