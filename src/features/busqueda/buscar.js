'use strict';
const { authenticate } = require('../../middleware/auth');
const { isClientOnly, esStaff, clienteIdOf, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { busqueda } = require('../../repositories');

// Busqueda global: GET /api/busqueda?q=texto[&limit=6]. Abierta a cualquier
// persona con sesion — cada tipo de resultado se acota en el repositorio a lo
// que esa persona ya puede ver (ver repositories/busqueda.js).
async function handler(req, res, next) {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const cliente = isClientOnly(req);
    const staff = esStaff(req);
    if (!cliente && !staff) return res.status(403).json({ message: 'No autorizado.' });
    if (cliente && !clienteIdOf(req)) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    if (q.length < 2) return res.json({ q, resultados: await busqueda.buscar({ q: '', ctx: {} }) });

    const resultados = await busqueda.buscar({
      q,
      limite: req.query.limit,
      ctx: {
        cliente,
        staff,
        idCliente: clienteIdOf(req),
        idUsuario: Number(req.user.sub),
        verTodo: puedeVerTodosLosExpedientes(req),
      },
    });
    res.json({ q, resultados });
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/', middleware: [authenticate], handler };
