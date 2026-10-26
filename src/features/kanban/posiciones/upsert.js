'use strict';
const { conAcceso, deCuerpo } = require('../_acceso');
const { body } = require('express-validator');
const { authenticate } = require('../../../middleware/auth');
const validate = require('../../../middleware/validate');
const { assertTareaEquipo } = require('../../../middleware/clientScope');
const { kanban, tareas, expedientes } = require('../../../repositories');
const notificar = require('../../../services/notificacionesCorreo');

const rules = [
  body('id_tablero').isInt({ min: 1 }).withMessage('id_tablero requerido.'),
  body('id_columna').isInt({ min: 1 }).withMessage('id_columna requerido.'),
  body('tipo_entidad').notEmpty().withMessage('tipo_entidad requerido.'),
];

async function handler(req, res, next) {
  try {
    // La columna tiene que ser del tablero indicado: si no, se podia acceder a
    // un tablero propio y colar la tarjeta en la columna de uno ajeno.
    const columna = await kanban.findColumnaById(Number(req.body.id_columna));
    if (!columna || Number(columna.id_tablero) !== Number(req.body.id_tablero)) {
      return res.status(404).json({ message: 'No encontrado.' });
    }
    // Y la tarea, una que el usuario pueda ver (si no, el tablero revelaria su titulo).
    if (req.body.id_tarea) {
      const tarea = await tareas.findById(Number(req.body.id_tarea));
      const exp = tarea ? await expedientes.findById(tarea.id_expediente) : null;
      if (!exp || !assertTareaEquipo(req, res, tarea, exp)) {
        if (!res.headersSent) res.status(404).json({ message: 'No encontrado.' });
        return;
      }
    }
    const row = await kanban.upsertPosicion(req.body, req.user.sub);
    // Correo de prueba al propio usuario, sin esperar (ver kanbanMovimiento).
    notificar.kanbanMovimiento(req.body, req.user.sub);
    res.status(200).json(row);
  } catch (err) { next(err); }
}
module.exports = {
  method: 'POST', path: '/',
  middleware: [authenticate, ...rules, validate, conAcceso(deCuerpo)],
  handler,
};
