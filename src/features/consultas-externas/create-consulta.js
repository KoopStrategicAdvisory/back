'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { consultasExternas } = require('../../repositories');
const notificar = require('../../services/notificacionesCorreo');

const rules = [
  body('id_radicado_publico').isInt({ min: 1 }),
  body('resultado').isIn(['sin_movimiento', 'actuacion_nueva', 'termino_corriendo']),
  body('observacion').optional({ checkFalsy: true }).trim(),
  body('fecha_consulta').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }),
];

async function handler(req, res, next) {
  try {
    // "repeticion" solo la marca la revisión automática: lo que llegue en el cuerpo se ignora.
    const row = await consultasExternas.create({ ...req.body, repeticion: false }, req.user.sub);
    // Si el resultado es una novedad, se le avisa por correo al abogado responsable (sin esperar).
    notificar.consultaExterna(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
