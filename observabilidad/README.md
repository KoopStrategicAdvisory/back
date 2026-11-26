# Monitoreo de KOOP (OpenTelemetry + Grafana)

El backend mide su propio funcionamiento con **OpenTelemetry** y lo envía a un colector. En local ese
colector es un Grafana que corre en Docker; desplegado puede ser cualquier servicio compatible
(Grafana Cloud, Datadog, Elastic, CloudWatch...) **sin cambiar el código**: solo la variable
`OTEL_EXPORTER_OTLP_ENDPOINT`.

## Revisar en tu equipo

1. Abre Docker Desktop.
2. Desde `C:\Workspace\koop\back`: `npm run monitoreo`
3. En el `.env` del backend agrega `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` y reinicia el backend.
   Debe aparecer: `[telemetria] OpenTelemetry activo`.
4. Abre http://localhost:3000 (usuario `admin`, clave `admin`) → Dashboards → carpeta **KOOP** →
   **KOOP — Consumo y salud**.
5. Para apagarlo: `npm run monitoreo:apagar` (los datos de monitoreo se borran).

## Qué se mide

| Sección del panel | Qué muestra |
|---|---|
| Consumo del plan | Plan actual, % usado, espacio usando / guardado / eliminados, usuarios internos, espacio por persona y por tipo de archivo, documentos subidos, bloqueos por límite del plan |
| Pagos (Mercado Pago) | Ingresos aprobados, cobros por estado, avisos (webhooks) recibidos y si fallaron |
| Salud técnica | Peticiones por segundo y tiempo de respuesta por ruta, % de errores 5xx, tiempo de las consultas a Postgres, errores y avisos del registro |

Además, en Grafana → **Explore** se pueden ver las **trazas** (Tempo: cada petición con sus consultas
SQL y cuánto tardó cada una) y todos los **registros** (Loki: lo que el backend escribe en consola).

## Privacidad

- Los valores de los parámetros SQL **nunca** se envían (solo la consulta y su duración).
- El nombre de cada persona solo viaja en local. En producción las métricas por usuario usan el id,
  salvo que se ponga `OTEL_INCLUIR_NOMBRES=true`.
- Sin `OTEL_EXPORTER_OTLP_ENDPOINT` la telemetría está apagada (así corren las pruebas y CI).

## Archivos

- `src/telemetria.js`: arranque de OpenTelemetry (se carga en la primera línea de `src/index.js`).
- `src/services/metricasNegocio.js`: métricas del consumo (`koop_*`).
- `src/services/registrosOtel.js`: copia `console.*` a los registros de OpenTelemetry.
- `observabilidad/docker-compose.yml`: Grafana + Prometheus + Loki + Tempo + colector (imagen `grafana/otel-lgtm`).
- `observabilidad/dashboards/koop-consumo.json`: el panel; si lo editas en Grafana, expórtalo aquí.
