'use strict';
const { authenticate } = require('../../middleware/auth');
const { avisos } = require('../../repositories');

async function handler(req, res, next) {
  try {
    // Solo se marca si el aviso es de quien lo pide; si no, se responde como si no existiera.
    const fila = await avisos.marcarLeido(Number(req.params.id), Number(req.user.sub));
    if (!fila) return res.status(404).json({ message: 'No encontrado.' });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
module.exports = { method: 'PUT', path: '/:id/leer', middleware: [authenticate], handler };
