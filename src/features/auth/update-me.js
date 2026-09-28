'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { isClientOnly } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const { users } = require('../../repositories');

const rules = [
  body('telefono_principal').optional({ nullable: true }).isString().isLength({ max: 30 })
    .withMessage('El teléfono no puede pasar de 30 caracteres.'),
  body('cargo').optional({ nullable: true }).isString().isLength({ max: 100 })
    .withMessage('El cargo no puede pasar de 100 caracteres.'),
  body('numero_tarjeta_prof').optional({ nullable: true }).isString().isLength({ max: 50 })
    .withMessage('El número de tarjeta profesional no puede pasar de 50 caracteres.'),
];

// La persona solo edita sus propios datos de contacto/profesionales — nunca el
// correo, el rol ni el estado de la cuenta (eso es del administrador). Cargo y
// tarjeta profesional solo aplican al equipo, no a un cliente.
async function handler(req, res, next) {
  try {
    const permitidos = ['telefono_principal'];
    if (!isClientOnly(req)) permitidos.push('cargo', 'numero_tarjeta_prof');

    const data = {};
    for (const campo of permitidos) {
      if (Object.prototype.hasOwnProperty.call(req.body, campo)) {
        const v = req.body[campo];
        data[campo] = typeof v === 'string' && v.trim() === '' ? null : v;
      }
    }
    if (data.numero_tarjeta_prof !== undefined) data.tarjeta_profesional = data.numero_tarjeta_prof != null;

    const updated = await users.update(Number(req.user.sub), data, req.user.sub);
    if (!updated) return res.status(404).json({ message: 'Usuario no encontrado.' });
    const user = await users.findById(req.user.sub);
    const { password_hash, password_reset_token, email_verification_token, ...safe } = user;
    return res.json(safe);
  } catch (err) { next(err); }
}

module.exports = { method: 'PUT', path: '/me', middleware: [authenticate, ...rules, validate], handler };
