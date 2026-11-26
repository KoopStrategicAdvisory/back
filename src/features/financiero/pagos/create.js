'use strict';
const { body } = require('express-validator');
const validate = require('../../../middleware/validate');
const { financiero } = require('../../../repositories');
const { conEscritura, permitirExpediente } = require('../_acceso');

const rules = [
  body('id_expediente').isInt({ min: 1 }).withMessage('id_expediente requerido.'),
  body('fecha_pago').notEmpty().withMessage('La fecha de pago es requerida.'),
  body('monto').isFloat({ min: 0 }).withMessage('El monto es requerido.'),
];

async function handler(req, res, next) {
  try {
    if (!(await permitirExpediente(req, res, req.body.id_expediente))) return;
    if (req.body.id_honorario) {
      const h = await financiero.findHonorarioById(Number(req.body.id_honorario));
      if (!h || Number(h.id_expediente) !== Number(req.body.id_expediente)) {
        return res.status(400).json({ message: 'El honorario no pertenece a ese expediente.' });
      }
    }
    const row = await financiero.createPago(req.body, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
}
module.exports = {
  method: 'POST', path: '/',
  middleware: [...conEscritura, ...rules, validate],
  handler,
};
