'use strict';
const { body, param } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { cambiarRevision } = require('../../repositories/seguimientoDiario');

// Cambia la página (portal) donde se revisa un proceso de la consulta diaria y/o si se revisa a mano o automática.
module.exports = {
  method: 'PUT', path: '/radicados/:id/revision',
  middleware: [authenticate, requireRoles('admin', 'lawyer'),
    param('id').isInt({ min: 1 }),
    body('organismo').isString().trim().notEmpty().withMessage('Elige la página donde se revisará.'),
    body('modalidad').optional().isIn(['manual', 'automatica']).withMessage('Indica manual o automatica.'), validate],
  async handler(req, res, next) {
    try { res.json(await cambiarRevision(req.params.id, req.body, req.user.sub)); }
    catch (err) { next(err); }
  },
};
