'use strict';
const { body } = require('express-validator');
const bcrypt   = require('bcrypt');
const { authenticate } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { users } = require('../../repositories');

const ROUNDS = parseInt(process.env.BCRYPT_SALT_ROUNDS || '10', 10);

const rules = [
  body('current_password').notEmpty().withMessage('La contraseña actual es requerida.'),
  body('new_password').isLength({ min: 8 }).withMessage('La contraseña nueva debe tener al menos 8 caracteres.'),
];

// Cambio de contraseña desde "Mi cuenta" (con sesión abierta). Pide la actual
// para que alguien con una sesión ajena abierta no pueda cambiarla. Un error
// de "contraseña actual incorrecta" responde 400 (no 401): un 401 haría que el
// front intente renovar la sesión y termine sacando a la persona.
async function handler(req, res, next) {
  try {
    const { current_password, new_password } = req.body;
    const user = await users.findById(req.user.sub);
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado.' });

    if (user.locked_until && new Date(user.locked_until) > new Date())
      return res.status(423).json({ message: 'Cuenta bloqueada temporalmente. Intenta más tarde.' });

    const ok = await bcrypt.compare(current_password, user.password_hash);
    if (!ok) {
      const attempts = await users.incrementFailedAttempts(user.id);
      if (attempts >= 5) {
        await users.lockUntil(user.id, new Date(Date.now() + 15 * 60 * 1000));
        return res.status(423).json({ message: 'Demasiados intentos fallidos. Cuenta bloqueada 15 min.' });
      }
      return res.status(400).json({ message: 'La contraseña actual no es correcta.' });
    }

    if (current_password === new_password)
      return res.status(400).json({ message: 'La contraseña nueva debe ser distinta de la actual.' });

    const password_hash = await bcrypt.hash(new_password, ROUNDS);
    await users.updatePassword(user.id, password_hash, user.id);
    await users.resetFailedAttempts(user.id);

    return res.status(200).json({ message: 'Contraseña actualizada correctamente.' });
  } catch (err) { next(err); }
}

module.exports = { method: 'POST', path: '/change-password', middleware: [authenticate, ...rules, validate], handler };
