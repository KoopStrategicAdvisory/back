'use strict';
const express = require('express');
const router  = express.Router();

const slices = [
  require('./agenda'),
  require('./list-eventos'),
  require('./get-evento'),
  require('./create-evento'),
  require('./update-evento'),
  require('./delete-evento'),
];

for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);

module.exports = router;
