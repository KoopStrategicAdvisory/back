'use strict';
const { param } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { consultasExternas } = require('../../repositories');

// Historial completo de un radicado revisado: seguimiento (desde/hasta, página, modalidad), cada revisión diaria y las
// actuaciones que el portal ha mostrado. Reúne todas las páginas donde se ha revisado ese mismo radicado.
module.exports = {
  method: 'GET', path: '/radicados/:id/historial',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), param('id').isInt({ min: 1 }), validate],
  async handler(req, res, next) {
    try { res.json(await consultasExternas.historialDeRadicado(req.params.id)); }
    catch (err) { next(err); }
  },
};
