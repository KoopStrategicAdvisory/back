'use strict';
const util = require('util');
const { logs } = require('@opentelemetry/api');

// Copia cada console.log/info/warn/error del backend como registro de OpenTelemetry (en Grafana
// aparecen en Loki). La consola sigue mostrando lo mismo de siempre.
const NIVELES = {
  debug: { numero: 5, texto: 'DEBUG' },
  log: { numero: 9, texto: 'INFO' },
  info: { numero: 9, texto: 'INFO' },
  warn: { numero: 13, texto: 'WARN' },
  error: { numero: 17, texto: 'ERROR' },
};

function conectarConsola() {
  const logger = logs.getLogger('koop-api');
  for (const [metodo, nivel] of Object.entries(NIVELES)) {
    const original = console[metodo].bind(console);
    console[metodo] = (...args) => {
      original(...args);
      try {
        logger.emit({
          severityNumber: nivel.numero,
          severityText: nivel.texto,
          body: util.format(...args),
        });
      } catch { /* la telemetría nunca debe tumbar la app */ }
    };
  }
}

module.exports = { conectarConsola };
