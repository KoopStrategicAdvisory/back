'use strict';
const express = require('express');
const router  = express.Router();

// Las rutas fijas (buscar) van antes que /:codigo.
const slices = [
  require('./buscar'),
  require('./listar'),
  require('./indice'),
  require('./get-articulo'),
];

for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);

module.exports = router;
