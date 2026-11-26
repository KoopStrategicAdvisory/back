'use strict';

const catalogos    = require('./catalogos');
const users        = require('./users');
const clientes     = require('./clientes');
const expedientes  = require('./expedientes');
const iterProcesal = require('./iter_procesal');
const tareas       = require('./tareas');
const actuaciones  = require('./actuaciones');
const notificaciones = require('./notificaciones');
const audiencias   = require('./audiencias');
const documentos   = require('./documentos');
const financiero   = require('./financiero');
const kanban       = require('./kanban');
const avisos       = require('./avisos');
const metricas     = require('./metricas');
const colaboracion = require('./colaboracion');
const auditoria    = require('./auditoria');
const consultasExternas = require('./consultasExternas');
const radicadosPublicos = require('./radicadosPublicos');
const calendario   = require('./calendario');
const busqueda     = require('./busqueda');
const normas       = require('./normas');
const planes       = require('./planes');
const identidades  = require('./identidades');

module.exports = {
  busqueda,
  normas,
  catalogos,
  users,
  clientes,
  expedientes,
  iterProcesal,
  tareas,
  actuaciones,
  notificaciones,
  audiencias,
  documentos,
  financiero,
  kanban,
  avisos,
  metricas,
  colaboracion,
  auditoria,
  consultasExternas,
  radicadosPublicos,
  calendario,
  planes,
  identidades,
};
