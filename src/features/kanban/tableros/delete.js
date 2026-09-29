'use strict';
const { soloPropietario, deTablero } = require('../_acceso');
const { authenticate } = require('../../../middleware/auth');
const AppError = require('../../../errors/AppError');
const { kanban } = require('../../../repositories');

async function handler(req, res, next) {
  try {
    // El tablero personal "Mis tareas" se crea solo al entrar: eliminarlo no tendria efecto.
    const tablero = await kanban.findTableroById(Number(req.params.id));
    if (tablero?.tipo_ambito === 'personal') {
      throw new AppError(409, 'El tablero personal "Mis tareas" no se puede eliminar.');
    }
    const row = await kanban.softDeleteTablero(Number(req.params.id), req.user.sub);
    if (!row) throw new AppError(404, 'Tablero no encontrado.');
    res.status(204).send();
  } catch (err) { next(err); }
}
module.exports = { method: 'DELETE', path: '/:id', middleware: [authenticate, soloPropietario(deTablero)], handler };
