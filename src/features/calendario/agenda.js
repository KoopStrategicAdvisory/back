'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, clienteIdOf } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { calendario } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { fecha_desde, fecha_hasta, id_expediente } = req.query;
    if (!fecha_desde || !fecha_hasta) throw new AppError(400, 'fecha_desde y fecha_hasta son requeridos.');

    let idCliente, idUsuario;
    if (isClientOnly(req)) {
      idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    } else {
      idUsuario = req.query.id_usuario ? Number(req.query.id_usuario) : undefined;
    }

    const rows = await calendario.findAgenda({
      fecha_desde,
      fecha_hasta,
      id_usuario: idUsuario,
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_cliente: idCliente,
    });
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/agenda', middleware: [authenticate], handler };
