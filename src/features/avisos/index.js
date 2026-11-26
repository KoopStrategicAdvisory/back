'use strict';
const express = require('express');
const router  = express.Router();
// 'leer-todos' va antes que '/:id/leer' solo por claridad (rutas distintas).
const slices  = [
  require('./list-avisos'),
  require('./leer-todos'),
  require('./leer-aviso'),
];
for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);
module.exports = router;
