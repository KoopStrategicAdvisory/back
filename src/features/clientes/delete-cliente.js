'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const AppError = require('../../errors/AppError');
const { clientes, expedientes } = require('../../repositories');

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    // Un cliente con casos abiertos no se elimina: sus expedientes quedarian
    // colgando de alguien que ya no aparece en ninguna lista.
    const abiertos = await expedientes.count({ id_cliente: id });
    if (abiertos > 0) {
      throw new AppError(409, `No se puede eliminar: este cliente tiene ${abiertos} expediente${abiertos === 1 ? '' : 's'} activo${abiertos === 1 ? '' : 's'}. Elimina o reasigna primero sus expedientes.`);
    }
    const row = await clientes.softDelete(id, req.user.sub);
    if (!row) throw new AppError(404, 'Cliente no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}

// Eliminar es solo del administrador (la pantalla ya lo ofrece solo en el modo
// "Administrar"); el resto del equipo crea y edita clientes, pero no los borra.
module.exports = {
  method: 'DELETE', path: '/:id',
  middleware: [authenticate, requireRoles('admin')],
  handler,
};
