'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const { clientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { search, active = 'true', limit = '50', offset = '0' } = req.query;
    const [rows, total] = await Promise.all([
      clientes.findAll({ search, active: active !== 'false', limit: Number(limit), offset: Number(offset) }),
      clientes.count({ search, active: active !== 'false' }),
    ]);
    res.json({ data: rows, total });
  } catch (err) { next(err); }
}

// La lista completa de clientes es del equipo: un cliente del portal no debe
// poder ver nombre, documento, correo y telefono de los demas.
module.exports = { method: 'GET', path: '/', middleware: [authenticate, requireStaff], handler };
