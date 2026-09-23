'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { iterProcesal } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const row = await iterProcesal.update(Number(req.params.id), req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Iter procesal no encontrado.');
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  // 'lawyer' tambien: es quien etiqueta de-quien-es-cada-paso en la pantalla
  // "Plantillas de tramite" (ver PlantillasTramite.jsx) — restringirlo a admin
  // dejaba a todo el equipo juridico sin poder usar la pantalla que se les
  // muestra en el menu.
  middleware: [authenticate, requireRoles('admin', 'lawyer')],
  handler,
};
