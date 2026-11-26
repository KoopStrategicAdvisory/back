'use strict';
// Telemetría con OpenTelemetry: trazas (cuánto tarda cada petición y cada consulta SQL), métricas
// (peticiones, errores, consumo del plan) y registros (console.*). Se envían por OTLP/HTTP a un
// colector — en local, el Grafana de `observabilidad/docker-compose.yml`; desplegado, el servicio
// que se elija (Grafana Cloud, Datadog, Elastic...) sin cambiar el código.
//
// Solo se activa si existe OTEL_EXPORTER_OTLP_ENDPOINT (p. ej. http://localhost:4318). Sin esa
// variable —pruebas, CI o un servidor sin colector— este archivo no hace nada.
// Debe cargarse ANTES que express/pg/http (primera línea de src/index.js).

const activo = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT) && process.env.NODE_ENV !== 'test';

if (activo) {
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { defaultResource, resourceFromAttributes } = require('@opentelemetry/resources');
  const { PeriodicExportingMetricReader } = require('@opentelemetry/sdk-metrics');
  const { BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs');
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
  const { OTLPMetricExporter } = require('@opentelemetry/exporter-metrics-otlp-http');
  const { OTLPLogExporter } = require('@opentelemetry/exporter-logs-otlp-http');
  const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');
  const { PgInstrumentation } = require('@opentelemetry/instrumentation-pg');

  const sdk = new NodeSDK({
    resource: defaultResource().merge(resourceFromAttributes({
      'service.name': process.env.OTEL_SERVICE_NAME || 'koop-api',
      'deployment.environment.name': process.env.NODE_ENV || 'development',
    })),
    traceExporter: new OTLPTraceExporter(),
    metricReaders: [new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter(),
      exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL || 15000),
    })],
    logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
    instrumentations: [
      new HttpInstrumentation({
        // No registrar las preflight de CORS: son ruido.
        ignoreIncomingRequestHook: (req) => req.method === 'OPTIONS',
      }),
      new ExpressInstrumentation(),
      // Nunca se envían los valores de los parámetros SQL (pueden traer datos de clientes).
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
    ],
  });
  sdk.start();
  require('./services/registrosOtel').conectarConsola();
  require('./services/metricasNegocio').iniciar();

  const apagar = () => sdk.shutdown().catch(() => {}).finally(() => process.exit(0));
  process.once('SIGTERM', apagar);
  process.once('SIGINT', apagar);
  console.log(`[telemetria] OpenTelemetry activo → ${process.env.OTEL_EXPORTER_OTLP_ENDPOINT}`);
}

module.exports = { activo };
