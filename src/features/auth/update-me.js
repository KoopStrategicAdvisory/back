'use strict';
const { body } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { isClientOnly } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const { users } = require('../../repositories');

// Preferencias de apariencia: solo estos valores, nada más (el resto se descarta).
// `tema` es el tema de toda la aplicación; `calendario` es el nombre antiguo (se sigue aceptando).
const TEMAS_CALENDARIO = ['cristal', 'sobrio', 'clasico', 'roble', 'contraste', 'neon'];
const RELOJES = ['digital', 'analogico', 'minimal', 'completo', 'mundial'];

const rules = [
  body('preferencias').optional().isObject().withMessage('Las preferencias no son válidas.'),
  body('preferencias.tema').optional().isIn(TEMAS_CALENDARIO).withMessage('Ese tema no existe.'),
  body('preferencias.calendario').optional().isIn(TEMAS_CALENDARIO).withMessage('Ese estilo de calendario no existe.'),
  body('preferencias.reloj').optional().isIn(RELOJES).withMessage('Ese estilo de reloj no existe.'),
  body('telefono_principal').optional({ nullable: true }).isString().isLength({ max: 30 })
    .withMessage('El teléfono no puede pasar de 30 caracteres.'),
  body('cargo').optional({ nullable: true }).isString().isLength({ max: 100 })
    .withMessage('El cargo no puede pasar de 100 caracteres.'),
  body('numero_tarjeta_prof').optional({ nullable: true }).isString().isLength({ max: 50 })
    .withMessage('El número de tarjeta profesional no puede pasar de 50 caracteres.'),
  // Se guarda como data URL (ya redimensionada/comprimida en el navegador
  // antes de mandarla) — no un archivo en S3, para que la foto se vea en
  // todas partes (sidebar, tareas asignadas...) sin pedir una URL firmada
  // por cada avatar que se dibuja. El limite es generoso para esa imagen
  // pequeña, no para cualquier archivo.
  body('foto_url').optional({ nullable: true }).isString().isLength({ max: 500000 })
    .withMessage('La foto es demasiado grande.'),
];

// La persona solo edita sus propios datos de contacto/profesionales — nunca el
// correo, el rol ni el estado de la cuenta (eso es del administrador). Cargo y
// tarjeta profesional solo aplican al equipo, no a un cliente; la foto de
// perfil es para cualquiera, equipo o cliente.
async function handler(req, res, next) {
  try {
    const permitidos = ['telefono_principal', 'foto_url'];
    if (!isClientOnly(req)) permitidos.push('cargo', 'numero_tarjeta_prof');

    const data = {};
    for (const campo of permitidos) {
      if (Object.prototype.hasOwnProperty.call(req.body, campo)) {
        const v = req.body[campo];
        data[campo] = typeof v === 'string' && v.trim() === '' ? null : v;
      }
    }
    if (data.numero_tarjeta_prof !== undefined) data.tarjeta_profesional = data.numero_tarjeta_prof != null;

    // Preferencias: se mezclan con las que ya había (cambiar el reloj no borra el calendario).
    if (req.body.preferencias && typeof req.body.preferencias === 'object') {
      const nuevas = {};
      if (TEMAS_CALENDARIO.includes(req.body.preferencias.tema)) nuevas.tema = req.body.preferencias.tema;
      if (TEMAS_CALENDARIO.includes(req.body.preferencias.calendario)) nuevas.calendario = req.body.preferencias.calendario;
      if (RELOJES.includes(req.body.preferencias.reloj)) nuevas.reloj = req.body.preferencias.reloj;
      if (Object.keys(nuevas).length) {
        const actual = await users.findById(Number(req.user.sub));
        data.preferencias = JSON.stringify({ ...(actual?.preferencias || {}), ...nuevas });
      }
    }

    const updated = await users.update(Number(req.user.sub), data, req.user.sub);
    if (!updated) return res.status(404).json({ message: 'Usuario no encontrado.' });
    const user = await users.findById(req.user.sub);
    const { password_hash, password_reset_token, email_verification_token, ...safe } = user;
    return res.json(safe);
  } catch (err) { next(err); }
}

module.exports = { method: 'PUT', path: '/me', middleware: [authenticate, ...rules, validate], handler };
