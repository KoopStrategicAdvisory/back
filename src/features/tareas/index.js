'use strict';
const express = require('express');
const router  = express.Router();
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');

// Las tareas, sus checklists y comentarios son trabajo interno del equipo
// ("presionar al cliente por el pago", estrategia...). Un cliente del portal no
// entra a nada de aqui; lo suyo se le muestra por actuaciones y documentos
// marcados como visibles.
router.use(authenticate, requireStaff);

const slices = [
  require('./mis-tareas'),
  require('./proximas-vencer'),
  require('./list-tareas'),
  require('./get-tarea'),
  require('./create-tarea'),
  require('./update-tarea'),
  require('./confirmar-realizada'),
  require('./delete-tarea'),
  require('./list-checklist'),
  require('./create-checklist'),
  require('./update-checklist'),
  require('./delete-checklist'),
];

for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);

module.exports = router;
