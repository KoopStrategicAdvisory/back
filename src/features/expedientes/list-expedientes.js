'use strict';
const { authenticate } = require('../../middleware/auth');
const { scopeExpedientesQuery, isClientOnly } = require('../../middleware/clientScope');
const { expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const { search, id_usuario, id_cliente, id_estado_proceso, active = 'true', limit = '50', offset = '0' } = req.query;
    // req.forcedIdCliente/req.forcedIdUsuario los pone scopeExpedientesQuery
    // cuando quien pregunta es solo-cliente o staff que no ve todos los
    // expedientes: pisan cualquier id_cliente/id_usuario de la query.
    const idClienteFilter = req.forcedIdCliente ?? (id_cliente ? Number(id_cliente) : undefined);
    const idUsuarioFilter = req.forcedIdUsuario ?? (id_usuario ? Number(id_usuario) : undefined);
    const [data, total] = await Promise.all([
      expedientes.findAll({
        con_radicado: req.query.con_radicado === 'true',
        search,
        id_usuario: idUsuarioFilter,
        id_cliente: idClienteFilter,
        id_estado_proceso: id_estado_proceso ? Number(id_estado_proceso) : undefined,
        id_tipo_proceso: req.query.id_tipo_proceso ? Number(req.query.id_tipo_proceso) : undefined,
        active: active !== 'false',
        limit: Number(limit),
        offset: Number(offset),
        orden: req.query.orden === 'asc' || req.query.orden === 'desc' ? req.query.orden : undefined,
        ocultar_terminados: req.query.ocultar_terminados === 'true',
      }),
      expedientes.count({
        con_radicado: req.query.con_radicado === 'true',
        search,
        id_usuario: idUsuarioFilter,
        id_cliente: idClienteFilter,
        id_estado_proceso: id_estado_proceso ? Number(id_estado_proceso) : undefined,
        id_tipo_proceso: req.query.id_tipo_proceso ? Number(req.query.id_tipo_proceso) : undefined,
        active: active !== 'false',
        ocultar_terminados: req.query.ocultar_terminados === 'true',
      }),
    ]);
    // Los PDFs/folios cuentan TODOS los documentos del expediente; el cliente
    // del portal solo ve los que se le marcaron visibles, asi que no se le
    // muestra un conteo que revelaria cuantos documentos internos hay.
    const filas = isClientOnly(req)
      ? data.map(({ total_pdfs, total_folios, pdfs_sin_contar, ...resto }) => resto)
      : data;
    res.json({ data: filas, total });
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/', middleware: [authenticate, scopeExpedientesQuery], handler };
