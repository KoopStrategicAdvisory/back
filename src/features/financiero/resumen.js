'use strict';
const { financiero } = require('../../repositories');
const { soloLectura, permitirExpediente } = require('./_acceso');

async function handler(req, res, next) {
  try {
    if (!(await permitirExpediente(req, res, req.params.idExpediente))) return;
    const resumen = await financiero.getResumen(Number(req.params.idExpediente));
    res.json(resumen);
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/resumen/:idExpediente', middleware: soloLectura, handler };
