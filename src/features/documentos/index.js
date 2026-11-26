'use strict';
const express = require('express');
const router  = express.Router();
const slices  = [
  require('./list-documentos'),
  require('./get-documento'),
  require('./get-download-url'),
  require('./upload-documento'),
  require('./upload-documentos-bulk'),
  require('./update-documento'),
  require('./delete-documento'),
  require('./restaurar-documento'),
  require('./contar-paginas'),
];
for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);
module.exports = router;
