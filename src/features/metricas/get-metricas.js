'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { metricas } = require('../../repositories');

// Métricas de toda la firma: solo administradores (la misma regla de Auditoría). Un abogado ve lo suyo en sus
// pantallas de siempre; aquí se ven cifras de todo el equipo, honorarios incluidos.
async function handler(req, res, next) {
  try {
    res.json(await metricas.obtener({ meses: req.query.meses }));
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/', middleware: [authenticate, requireRoles('admin')], handler };
