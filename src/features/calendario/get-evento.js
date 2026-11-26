'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, clienteIdOf } = require('../../middleware/clientScope');
const AppError = require('../../errors/AppError');
const { calendario } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await calendario.findEventoById(id);
    if (!row) throw new AppError(404, 'Evento no encontrado.');
    if (isClientOnly(req)) {
      const idCliente = clienteIdOf(req);
      // Misma regla de visibilidad que la lista (todos los clientes / propio
      // expediente / en la lista de objetivo) — se reusa findEventos en vez
      // de duplicar la condicion para no tener dos versiones de la regla.
      const visibles = idCliente ? await calendario.findEventos({ id_cliente: idCliente }) : [];
      if (!visibles.some((e) => Number(e.id) === id)) throw new AppError(404, 'Evento no encontrado.');
    }
    res.json(row);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/eventos/:id', middleware: [authenticate], handler };
