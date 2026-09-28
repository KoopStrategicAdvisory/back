'use strict';
const { financiero } = require('../../../repositories');
const { soloLectura, filtroDeLista, paginacion } = require('../_acceso');

async function handler(req, res, next) {
  try {
    const filtro = await filtroDeLista(req, res);
    if (!filtro) return;
    const rows = await financiero.findHonorarios({
      ...filtro,
      active: req.query.active !== 'false', ...paginacion(req),
    });
    res.json(rows);
  } catch (err) { next(err); }
}
module.exports = { method: 'GET', path: '/', middleware: soloLectura, handler };
