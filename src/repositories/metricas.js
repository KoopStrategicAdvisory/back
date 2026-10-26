'use strict';
// Métricas de TODA la firma para la pantalla Administrar → Métricas. Solo lectura: nada aquí escribe en la base.
// Cada bloque se consulta aparte y, si uno falla, el resto se entrega igual (el bloque que falló va en `incompletos`).
const { getDb } = require('../db/client');
const { ESTADOS_TERMINADOS } = require('./expedientes');

const SISTEMA_EMAIL = 'sistema.rama-judicial@koop.internal';
const ESTADOS_CERRADOS = `(et.nombre ILIKE '%complet%' OR et.nombre ILIKE '%cancel%')`;
const HOY = `(now() AT TIME ZONE 'America/Bogota')::date`;

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

// Serie mensual con los meses sin datos en cero: [{ mes: '2026-05', total: 3 }, …]
async function serieMensual(db, meses, { tabla, columna, condicion = 'TRUE', suma = null }) {
  const valor = suma ? `COALESCE(SUM(${suma}), 0)` : 'COUNT(*)';
  const { rows } = await db.query(`
    SELECT to_char(m, 'YYYY-MM') AS mes, COALESCE(c.total, 0)::float AS total
    FROM generate_series(date_trunc('month', now()) - make_interval(months => $1::int - 1), date_trunc('month', now()), interval '1 month') m
    LEFT JOIN (
      SELECT date_trunc('month', ${columna}::timestamptz) AS mes, ${valor} AS total
      FROM ${tabla} WHERE ${condicion} GROUP BY 1
    ) c ON c.mes = m
    ORDER BY m`, [meses]);
  return rows.map((r) => ({ mes: r.mes, total: num(r.total) }));
}

async function obtener({ meses = 12 } = {}) {
  const db = await getDb();
  const M = Math.min(Math.max(Number(meses) || 12, 3), 36);
  const incompletos = [];
  const seguro = async (nombre, fn, porDefecto) => {
    try { return await fn(); } catch (e) { incompletos.push(nombre); console.error(`[METRICAS] "${nombre}" falló:`, e.message); return porDefecto; }
  };
  const uno = async (sql, params = []) => (await db.query(sql, params)).rows[0] || {};

  const [
    resumen, expedientes, tareas, audiencias, documentos, consultas, financiero, actividad,
  ] = await Promise.all([
    // ── Resumen: los números grandes de arriba ──
    seguro('resumen', async () => {
      const r = await uno(`
        SELECT
          (SELECT COUNT(*) FROM expediente WHERE active) AS expedientes_activos,
          -- "En curso" = los que siguen requiriendo revisión; "terminados" = sentencia, ganado, perdido, archivado, conciliado, desistido.
          (SELECT COUNT(*) FROM expediente e WHERE e.active AND NOT EXISTS (
             SELECT 1 FROM estado_proceso ept WHERE ept.id = e.id_estado_proceso AND ept.nombre = ANY($2::text[]))) AS expedientes_en_curso,
          (SELECT COUNT(*) FROM expediente e WHERE e.active AND EXISTS (
             SELECT 1 FROM estado_proceso ept WHERE ept.id = e.id_estado_proceso AND ept.nombre = ANY($2::text[]))) AS expedientes_terminados,
          (SELECT COUNT(*) FROM expediente WHERE active AND created_at >= now() - interval '30 days') AS expedientes_nuevos_30d,
          (SELECT COUNT(*) FROM clientes WHERE active) AS clientes_activos,
          (SELECT COUNT(*) FROM users WHERE active AND id_cliente IS NOT NULL) AS clientes_con_portal,
          (SELECT COUNT(*) FROM users u WHERE u.active AND u.email <> $1 AND EXISTS (
             SELECT 1 FROM user_rol ur JOIN roles r ON r.id = ur.id_rol
             WHERE ur.id_usuario = u.id AND r.nombre NOT IN ('cliente', 'emprendedor'))) AS equipo,
          (SELECT COUNT(*) FROM tareas t JOIN estado_tarea et ON et.id = t.id_estado_tarea WHERE t.active AND NOT ${ESTADOS_CERRADOS}) AS tareas_abiertas,
          (SELECT COUNT(*) FROM tareas t JOIN estado_tarea et ON et.id = t.id_estado_tarea
             WHERE t.active AND NOT ${ESTADOS_CERRADOS} AND t.fecha_limite < ${HOY}) AS tareas_vencidas,
          (SELECT COUNT(*) FROM tareas WHERE active AND fecha_completado >= now() - interval '30 days') AS tareas_completadas_30d,
          (SELECT COUNT(*) FROM audiencias WHERE active AND COALESCE(estado, 'programada') = 'programada' AND fecha_programada >= now() AND fecha_programada < now() + interval '30 days') AS audiencias_proximas_30d,
          (SELECT COUNT(*) FROM documentos WHERE active) AS documentos`, [SISTEMA_EMAIL, ESTADOS_TERMINADOS]);
      return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, num(v)]));
    }, {}),

    // ── Expedientes ──
    seguro('expedientes', async () => {
      const [porEstado, porMateria, porResponsable, porCalidad, nuevos] = await Promise.all([
        db.query(`SELECT COALESCE(ep.nombre, 'Sin estado') AS nombre, COUNT(*)::int AS total FROM expediente e
                  LEFT JOIN estado_proceso ep ON ep.id = e.id_estado_proceso WHERE e.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        db.query(`SELECT COALESCE(tp.nombre, 'Sin materia') AS nombre, COUNT(*)::int AS total FROM expediente e
                  LEFT JOIN tipo_proc_subtipo_proc_tipo_pre combo ON combo.id = e.id_tipo_proc_subtipo_proc_tipo_pre
                  LEFT JOIN tipo_proceso tp ON tp.id = combo.id_tipo_proceso WHERE e.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        db.query(`SELECT COALESCE(u.nombre, 'Sin responsable') AS nombre, COUNT(*)::int AS total FROM expediente e
                  LEFT JOIN users u ON u.id = e.id_usuario WHERE e.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        db.query(`SELECT COALESCE(cu.calidad, 'Sin definir') AS nombre, COUNT(*)::int AS total FROM expediente e
                  LEFT JOIN calidad_usuario cu ON cu.id = e.id_calidad_usuario WHERE e.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        serieMensual(db, M, { tabla: 'expediente', columna: 'created_at', condicion: 'active' }),
      ]);
      return { por_estado: porEstado.rows, por_materia: porMateria.rows, por_responsable: porResponsable.rows, por_calidad: porCalidad.rows, nuevos_por_mes: nuevos };
    }, { por_estado: [], por_materia: [], por_responsable: [], por_calidad: [], nuevos_por_mes: [] }),

    // ── Tareas ──
    seguro('tareas', async () => {
      const [porEstado, porPrioridad, porResponsable, cierre, completadas, creadas] = await Promise.all([
        db.query(`SELECT et.nombre AS nombre, COUNT(*)::int AS total FROM tareas t JOIN estado_tarea et ON et.id = t.id_estado_tarea
                  WHERE t.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        db.query(`SELECT COALESCE(p.nombre, 'Sin prioridad') AS nombre, COUNT(*)::int AS total FROM tareas t
                  JOIN estado_tarea et ON et.id = t.id_estado_tarea LEFT JOIN prioridad p ON p.id = t.id_prioridad
                  WHERE t.active AND NOT ${ESTADOS_CERRADOS} GROUP BY 1 ORDER BY 2 DESC, 1`),
        db.query(`SELECT COALESCE(u.nombre, 'Sin asignar') AS nombre,
                    COUNT(*) FILTER (WHERE NOT ${ESTADOS_CERRADOS})::int AS abiertas,
                    COUNT(*) FILTER (WHERE NOT ${ESTADOS_CERRADOS} AND t.fecha_limite < ${HOY})::int AS vencidas,
                    COUNT(*) FILTER (WHERE t.fecha_completado >= now() - interval '30 days')::int AS completadas_30d
                  FROM tareas t JOIN estado_tarea et ON et.id = t.id_estado_tarea LEFT JOIN users u ON u.id = t.id_usuario_asignado
                  WHERE t.active GROUP BY 1 ORDER BY abiertas DESC, completadas_30d DESC, 1`),
        uno(`SELECT AVG(EXTRACT(epoch FROM (fecha_completado - fecha_creacion)) / 86400.0)::float AS dias, COUNT(*)::int AS tareas
             FROM tareas WHERE active AND fecha_completado IS NOT NULL AND fecha_completado >= now() - interval '90 days'`),
        serieMensual(db, M, { tabla: 'tareas', columna: 'fecha_completado', condicion: 'active AND fecha_completado IS NOT NULL' }),
        serieMensual(db, M, { tabla: 'tareas', columna: 'fecha_creacion', condicion: 'active' }),
      ]);
      return {
        por_estado: porEstado.rows, abiertas_por_prioridad: porPrioridad.rows,
        por_responsable: porResponsable.rows.map((r) => ({ nombre: r.nombre, abiertas: num(r.abiertas), vencidas: num(r.vencidas), completadas_30d: num(r.completadas_30d) })),
        promedio_dias_cierre: cierre.dias === null || cierre.dias === undefined ? null : Math.round(Number(cierre.dias) * 10) / 10,
        tareas_cerradas_90d: num(cierre.tareas),
        completadas_por_mes: completadas, creadas_por_mes: creadas,
      };
    }, { por_estado: [], abiertas_por_prioridad: [], por_responsable: [], promedio_dias_cierre: null, tareas_cerradas_90d: 0, completadas_por_mes: [], creadas_por_mes: [] }),

    // ── Audiencias ──
    seguro('audiencias', async () => {
      const [porEstado, porMes, proximas] = await Promise.all([
        db.query(`SELECT COALESCE(estado, 'programada') AS nombre, COUNT(*)::int AS total FROM audiencias WHERE active GROUP BY 1 ORDER BY 2 DESC, 1`),
        serieMensual(db, M, { tabla: 'audiencias', columna: 'fecha_programada', condicion: 'active' }),
        db.query(`SELECT a.id, a.tipo_audiencia, a.fecha_programada, a.modalidad, e.numero_de_expediente, c.nombre AS nombre_cliente
                  FROM audiencias a JOIN expediente e ON e.id = a.id_expediente LEFT JOIN clientes c ON c.id = e.id_cliente
                  WHERE a.active AND COALESCE(a.estado, 'programada') = 'programada' AND a.fecha_programada >= now() ORDER BY a.fecha_programada LIMIT 6`),
      ]);
      return { por_estado: porEstado.rows, por_mes: porMes, proximas: proximas.rows };
    }, { por_estado: [], por_mes: [], proximas: [] }),

    // ── Documentos ──
    seguro('documentos', async () => {
      const [porTipo, porMes, totales] = await Promise.all([
        db.query(`SELECT COALESCE(td.nombre, 'Sin tipo') AS nombre, COUNT(*)::int AS total FROM documentos d
                  LEFT JOIN tipo_documento td ON td.id = d.id_tipo_documento WHERE d.active GROUP BY 1 ORDER BY 2 DESC, 1`),
        serieMensual(db, M, { tabla: 'documentos', columna: 'fecha_carga', condicion: 'active' }),
        uno(`SELECT COUNT(*)::int AS total, COALESCE(SUM(tamano_bytes), 0)::float AS bytes,
                    COALESCE(SUM(num_paginas), 0)::int AS folios FROM documentos WHERE active`),
      ]);
      return { total: num(totales.total), bytes: num(totales.bytes), folios: num(totales.folios), por_tipo: porTipo.rows, cargados_por_mes: porMes };
    }, { total: 0, bytes: 0, folios: 0, por_tipo: [], cargados_por_mes: [] }),

    // ── Consultas externas (Rama Judicial y otros portales) ──
    seguro('consultas', async () => {
      const [seguimiento, resultados, conError, porMes] = await Promise.all([
        db.query(`SELECT modalidad AS nombre, COUNT(*)::int AS total FROM seguimiento_diario WHERE hasta IS NULL GROUP BY 1 ORDER BY 2 DESC`),
        db.query(`SELECT resultado AS nombre, COUNT(*)::int AS total FROM consulta_externa_diaria
                  WHERE fecha_consulta >= ${HOY} - 30 AND NOT repeticion GROUP BY 1 ORDER BY 2 DESC, 1`),
        uno(`SELECT COUNT(*)::int AS total FROM expediente_radicado_publico WHERE active AND ultimo_error_consulta IS NOT NULL`),
        serieMensual(db, M, { tabla: 'consulta_externa_diaria', columna: 'fecha_consulta', condicion: `resultado = 'actuacion_nueva' AND NOT repeticion` }),
      ]);
      return { seguimiento: seguimiento.rows, resultados_30d: resultados.rows, con_error: num(conError.total), actuaciones_nuevas_por_mes: porMes };
    }, { seguimiento: [], resultados_30d: [], con_error: 0, actuaciones_nuevas_por_mes: [] }),

    // ── Finanzas (solo pesos colombianos; otras monedas no se mezclan) ──
    seguro('financiero', async () => {
      const [t, pagosMes] = await Promise.all([
        uno(`SELECT
               (SELECT COALESCE(SUM(monto_total_pactado), 0) FROM honorarios WHERE active AND moneda = 'COP' AND estado IS DISTINCT FROM 'anulado') AS pactado,
               (SELECT COALESCE(SUM(monto), 0) FROM pagos WHERE active AND moneda = 'COP' AND estado IS DISTINCT FROM 'rechazado' AND estado IS DISTINCT FROM 'anulado' AND estado IS DISTINCT FROM 'pendiente') AS recibido,
               (SELECT COALESCE(SUM(monto), 0) FROM pagos WHERE active AND moneda = 'COP' AND estado = 'pendiente') AS por_confirmar,
               (SELECT COALESCE(SUM(monto), 0) FROM gastos_proceso WHERE active AND moneda = 'COP') AS gastos,
               (SELECT COALESCE(SUM(monto), 0) FROM gastos_proceso WHERE active AND moneda = 'COP' AND reembolsable AND NOT reembolsado) AS por_reembolsar`),
        serieMensual(db, M, { tabla: 'pagos', columna: 'fecha_pago', suma: 'monto',
          condicion: `active AND moneda = 'COP' AND estado IS DISTINCT FROM 'rechazado' AND estado IS DISTINCT FROM 'anulado' AND estado IS DISTINCT FROM 'pendiente'` }),
      ]);
      const pactado = num(t.pactado); const recibido = num(t.recibido);
      return { moneda: 'COP', pactado, recibido, por_cobrar: Math.max(pactado - recibido, 0), por_confirmar: num(t.por_confirmar), gastos: num(t.gastos), por_reembolsar: num(t.por_reembolsar), recibido_por_mes: pagosMes };
    }, { moneda: 'COP', pactado: 0, recibido: 0, por_cobrar: 0, por_confirmar: 0, gastos: 0, por_reembolsar: 0, recibido_por_mes: [] }),

    // ── Actividad del equipo (lo que queda en la auditoría) ──
    seguro('actividad', async () => {
      const [porUsuario, porDia, total] = await Promise.all([
        db.query(`SELECT COALESCE(u.nombre, 'Sistema') AS nombre, COUNT(*)::int AS total FROM auditoria a
                  LEFT JOIN users u ON u.id = a.id_usuario WHERE a.created_at >= now() - interval '30 days'
                  GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`),
        db.query(`SELECT to_char(d, 'YYYY-MM-DD') AS dia, COALESCE(c.total, 0)::int AS total
                  FROM generate_series(${HOY} - 29, ${HOY}, interval '1 day') d
                  LEFT JOIN (SELECT (created_at AT TIME ZONE 'America/Bogota')::date AS dia, COUNT(*) AS total FROM auditoria
                             WHERE created_at >= now() - interval '31 days' GROUP BY 1) c ON c.dia = d::date ORDER BY d`),
        uno(`SELECT COUNT(*)::int AS total FROM auditoria WHERE created_at >= now() - interval '30 days'`),
      ]);
      return { acciones_30d: num(total.total), por_usuario: porUsuario.rows, por_dia: porDia.rows.map((r) => ({ dia: r.dia, total: num(r.total) })) };
    }, { acciones_30d: 0, por_usuario: [], por_dia: [] }),
  ]);

  return {
    generado_en: new Date().toISOString(),
    meses: M,
    incompletos,
    resumen, expedientes, tareas, audiencias, documentos, consultas, financiero, actividad,
  };
}

module.exports = { obtener };
