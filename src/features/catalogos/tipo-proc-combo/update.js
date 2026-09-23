'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const AppError = require('../../../errors/AppError');
const { catalogos } = require('../../../repositories');

// Unico uso: marcar/desmarcar que un abogado ya revisó y robusteció la
// plantilla completa de esta materia (pasos correctos, etiquetados por
// calidad) — ver src/db/etapas-calidad.sql. No se editan aquí los datos
// propios de la combinación (tipo/subtipo/pretensión).
const rules = [
  body('plantilla_revisada').isBoolean().withMessage('plantilla_revisada debe ser true o false.'),
];

async function handler(req, res, next) {
  try {
    const row = await catalogos.tipoProcSubtipo.setRevisada(
      Number(req.params.id), req.body.plantilla_revisada, req.user.sub
    );
    if (!row) throw new AppError(404, 'No encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  // Contenido juridico: lo marca un abogado, no solo un administrador.
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
