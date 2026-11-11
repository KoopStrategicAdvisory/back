'use strict';
const { query } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { consultasExternas } = require('../../repositories');

// Las actuaciones NUEVAS de la semana (panel del escritorio): solo lo que se detectó nuevo, una vez cada una.
module.exports = {
  method: 'GET', path: '/actuaciones-nuevas',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), query('dias').optional().isInt({ min: 1, max: 31 }), validate],
  async handler(req, res, next) {
    try {
      const items = await consultasExternas.actuacionesNuevas({ dias: req.query.dias ? Number(req.query.dias) : 7 });
      res.json({ items, total: items.length, dias: req.query.dias ? Number(req.query.dias) : 7 });
    } catch (err) { next(err); }
  },
};
