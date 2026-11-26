'use strict';
const express = require('express');
const router  = express.Router();
const slices  = [
  require('./get-plan'),
  require('./update-plan'),
  require('./get-uso'),
  require('./checkout'),
  require('./get-checkout'),
  require('./cancelar-suscripcion'),
  require('./list-pagos'),
  require('./webhook-mercadopago'),
];
for (const { method, path, middleware, handler } of slices)
  router[method.toLowerCase()](path, ...middleware, handler);
module.exports = router;
