'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, clienteIdOf } = require('../../middleware/clientScope');
const { calendario } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { fecha_desde, fecha_hasta, id_expediente, id_usuario_responsable, active } = req.query;
    let idCliente;
    if (isClientOnly(req)) {
      idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    }
    const rows = await calendario.findEventos({
      fecha_desde: fecha_desde || undefined,
      fecha_hasta: fecha_hasta || undefined,
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_usuario_responsable: !idCliente && id_usuario_responsable ? Number(id_usuario_responsable) : undefined,
      id_cliente: idCliente,
      active: active !== 'false',
    });
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/eventos', middleware: [authenticate], handler };
