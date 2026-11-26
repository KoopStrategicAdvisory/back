'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, esStaff, clienteIdOf, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { calendario, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { fecha_desde, fecha_hasta, id_expediente, id_usuario_responsable, active } = req.query;
    let idCliente, idsPropios;
    if (isClientOnly(req)) {
      idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    } else if (!esStaff(req)) {
      return res.status(403).json({ message: 'No autorizado.' });
    } else if (!puedeVerTodosLosExpedientes(req)) {
      idsPropios = (await expedientes.findIdsByUsuario(Number(req.user.sub))).map(Number);
      if (id_expediente && !idsPropios.includes(Number(id_expediente))) {
        return res.status(404).json({ message: 'No encontrado.' });
      }
    }
    let rows = await calendario.findEventos({
      fecha_desde: fecha_desde || undefined,
      fecha_hasta: fecha_hasta || undefined,
      id_expediente: id_expediente ? Number(id_expediente) : undefined,
      id_usuario_responsable: !idCliente && id_usuario_responsable ? Number(id_usuario_responsable) : undefined,
      id_cliente: idCliente,
      active: active !== 'false',
    });
    // Reuniones ligadas al expediente de otro abogado no se ven.
    if (idsPropios) rows = rows.filter((ev) => !ev.id_expediente || idsPropios.includes(Number(ev.id_expediente)));
    res.json(rows);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/eventos', middleware: [authenticate], handler };
