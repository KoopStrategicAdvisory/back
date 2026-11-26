'use strict';
const { body } = require('express-validator');
const { soloPropietario, deTablero } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const validate = require('../../../middleware/validate');
const { kanban } = require('../../../repositories');

const rules = [body('ids').isArray({ min: 1 }).withMessage('ids debe ser la lista de columnas en su nuevo orden.')];

// Recibe TODAS las columnas activas del tablero en el orden deseado.
async function handler(req, res, next) {
  try {
    // Mismo motivo que en update.js: el orden de "Mis tareas" queda fijo.
    const tablero = await kanban.findTableroById(Number(req.params.id));
    if (tablero?.tipo_ambito === 'personal') {
      throw new AppError(409, 'Las columnas de "Mis tareas" no se pueden reordenar.');
    }
    const columnas = await kanban.reordenarColumnas(Number(req.params.id), req.body.ids, req.user.sub);
    if (!columnas) return res.status(400).json({ message: 'La lista debe traer exactamente las columnas del tablero, cada una una sola vez.' });
    res.json(columnas);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id/columnas-orden',
  middleware: [authenticate, soloPropietario(deTablero), ...rules, validate],
  handler,
};
