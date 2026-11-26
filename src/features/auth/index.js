'use strict';
const express = require('express');
const router  = express.Router();

const slices = [
  require('./register'),
  require('./login'),
  require('./logout'),
  require('./me'),
  require('./update-me'),
  require('./change-password'),
  require('./refresh'),
  require('./forgot-password'),
  require('./reset-password'),
  require('./verify-email'),
  require('./oauth'), // varias rutas: entrar con Google / Microsoft
];

for (const { method, path, middleware, handler } of slices.flat())
  router[method.toLowerCase()](path, ...middleware, handler);

module.exports = router;
