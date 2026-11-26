'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, esStaff, clienteIdOf, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { calendario, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { fecha_desde, fecha_hasta, id_expediente } = req.query;
    if (!fecha_desde || !fecha_hasta) throw new AppError(400, 'fecha_desde y fecha_hasta son requeridos.');

    let idCliente, idUsuario, idExpedienteIn;
    if (isClientOnly(req)) {
      idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    } else if (!esStaff(req)) {
      return res.status(403).json({ message: 'No autorizado.' });
    } else {
      idUsuario = req.query.id_usuario ? Number(req.query.id_usuario) : undefined;
      // Un abogado que no ve todos los expedientes solo ve la agenda de los
      // suyos, aunque pida la de otra persona con id_usuario.
      if (!puedeVerTodosLosExpedientes(req)) {
        idExpedienteIn = await expedientes.findIdsByUsuario(Number(req.user.sub));
        if (id_expediente && !idExpedienteIn.map(Number).includes(Number(id_expediente))) {
          return res.status(404).json({ message: 'No encontrado.' });
        }
      }
    }

    const rows = await calendario.findAgenda({
      fecha_desde,
      fecha_hasta,
      id_usuario: idUsuario,
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_cliente: idCliente,
      id_expediente_in: idExpedienteIn,
    });
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/agenda', middleware: [authenticate], handler };
