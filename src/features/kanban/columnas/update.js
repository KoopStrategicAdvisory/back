'use strict';
const { soloPropietario, deColumna } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

const { body } = require('express-validator');
const validate = require('../../../middleware/validate');

const rules = [
  body('nombre').optional().trim().notEmpty().withMessage('El nombre no puede quedar vacío.'),
  body('wip_limit').optional({ nullable: true }).isInt({ min: 1 }).withMessage('El límite debe ser un entero >= 1.'),
  body('color').optional({ nullable: true }).matches(/^#[0-9A-Fa-f]{6}$/).withMessage('El color debe ser un código hexadecimal de 6 dígitos, ej: #00FFFF.'),
  body('es_final').optional().isBoolean().withMessage('es_final debe ser verdadero o falso.'),
];

async function handler(req, res, next) {
  try {
    const columna = await kanban.findColumnaById(Number(req.params.id));
    if (!columna) throw new AppError(404, 'Columna no encontrada.');
    // El tablero "Mis tareas" (tipo_ambito 'personal', uno por usuario, creado
    // solo) tiene una columna por cada estado real de tarea — cambiarla
    // rompe ese enganche. Un tablero personalizado si se puede editar libre.
    const tablero = await kanban.findTableroById(columna.id_tablero);
    if (tablero?.tipo_ambito === 'personal') {
      throw new AppError(409, 'Las columnas de "Mis tareas" no se pueden modificar.');
    }
    const row = await kanban.updateColumna(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Columna no encontrada.');
    res.json(row);
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id', middleware: [authenticate, soloPropietario(deColumna), ...rules, validate], handler };
