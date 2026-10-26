'use strict';
const { getDb } = require('../db/client');

// Busqueda global ("omni"): una sola consulta que recorre clientes,
// expedientes, tareas, documentos, actuaciones, audiencias, radicados y equipo.
// Cada tipo respeta lo que esa persona ya puede ver en su pantalla normal (el
// cliente del portal solo lo suyo; un abogado solo sus expedientes; quien ve
// todo, todo) — la busqueda nunca amplia el acceso, solo lo recorre de una vez.

const staffRolesNombres = ['admin', 'super_admin', 'socio', 'abogado', 'asociado', 'junior', 'paralegal', 'secretario', 'contador', 'emprendedor'];

// Sin tildes ni mayusculas en ambos lados ("garcia" encuentra "García").
const norm = (expr) => `translate(lower(coalesce((${expr})::text, '')), 'áéíóúüñ', 'aeiouun')`;
const hay = (...cols) => `concat_ws(' ', ${cols.join(', ')})`;

function limpiarToken(t) {
  let s = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Una cedula escrita con puntos ("1.032.465.160") debe encontrar 1032465160.
  if (/^[\d.,]+$/.test(s) && s.replace(/[.,]/g, '').length > 3) s = s.replace(/[.,]/g, '');
  return s.replace(/[\\%_]/g, '\\$&');
}

function tokensDe(q) {
  return String(q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).map(limpiarToken).filter(Boolean);
}

async function buscar({ q, limite = 6, ctx }) {
  const tokens = tokensDe(q);
  const vacio = { clientes: [], expedientes: [], tareas: [], documentos: [], actuaciones: [], audiencias: [], radicados: [], equipo: [] };
  if (!tokens.length) return vacio;
  const db = await getDb();
  const tope = Math.min(Math.max(parseInt(limite, 10) || 6, 1), 20);

  const cond = (vals, haystack) => tokens.map((t) => { vals.push(`%${t}%`); return `${norm(haystack)} LIKE $${vals.length}`; }).join(' AND ');
  const scopeExp = (vals, alias = 'e') => {
    if (ctx.cliente) { vals.push(ctx.idCliente); return `${alias}.id_cliente = $${vals.length}`; }
    if (ctx.verTodo) return 'TRUE';
    vals.push(ctx.idUsuario); return `${alias}.id_usuario = $${vals.length}`;
  };
  const q1 = async (sql, vals) => (await db.query(sql, vals)).rows;
  const soloStaff = (fn) => (ctx.staff ? fn() : Promise.resolve([]));

  const [clientes, expedientes, tareas, documentos, actuaciones, audiencias, radicados, equipo] = await Promise.all([
    soloStaff(() => {
      const vals = [];
      return q1(`SELECT c.id, c.nombre, c.tipo_documento, c.numero_documento, c.email, c.telefono
                 FROM clientes c WHERE c.active AND ${cond(vals, hay('c.nombre', 'c.numero_documento', 'c.email', 'c.telefono'))}
                 ORDER BY c.nombre LIMIT ${tope}`, vals);
    }),
    (() => {
      const vals = []; const sc = scopeExp(vals);
      return q1(`SELECT e.id, e.numero_de_expediente, e.juzgado_o_autoridad_que_conoce AS juzgado, e.contraparte,
                        cl.nombre AS nombre_cliente, ep.nombre AS estado
                 FROM expediente e
                 LEFT JOIN clientes cl ON cl.id = e.id_cliente
                 LEFT JOIN estado_proceso ep ON ep.id = e.id_estado_proceso
                 WHERE e.active AND ${sc}
                   AND ${cond(vals, hay('e.numero_de_expediente', 'e.numero_radicado_despacho', 'e.juzgado_o_autoridad_que_conoce', 'e.contraparte', 'cl.nombre', 'cl.numero_documento'))}
                 ORDER BY e.updated_at DESC LIMIT ${tope}`, vals);
    })(),
    soloStaff(() => {
      const vals = [];
      let sc = 'TRUE';
      if (!ctx.verTodo) { vals.push(ctx.idUsuario); sc = `(e.id_usuario = $${vals.length} OR t.id_usuario_asignado = $${vals.length})`; }
      return q1(`SELECT t.id, t.titulo, t.id_expediente, e.numero_de_expediente, et.nombre AS estado,
                        to_char(t.fecha_limite, 'YYYY-MM-DD') AS fecha
                 FROM tareas t
                 JOIN expediente e ON e.id = t.id_expediente
                 LEFT JOIN estado_tarea et ON et.id = t.id_estado_tarea
                 WHERE t.active AND e.active AND ${sc}
                   AND ${cond(vals, hay('t.titulo', 't.descripcion', 'e.numero_de_expediente'))}
                 ORDER BY t.updated_at DESC LIMIT ${tope}`, vals);
    }),
    (() => {
      const vals = []; const sc = scopeExp(vals);
      return q1(`SELECT d.id, d.titulo, d.nombre_archivo, d.id_expediente, e.numero_de_expediente, td.nombre AS tipo
                 FROM documentos d
                 JOIN expediente e ON e.id = d.id_expediente
                 LEFT JOIN tipo_documento td ON td.id = d.id_tipo_documento
                 WHERE d.active AND e.active AND ${sc} ${ctx.cliente ? 'AND d.visibilidad_cliente' : ''}
                   AND ${cond(vals, hay('d.titulo', 'd.nombre_archivo', 'd.descripcion', 'td.nombre', 'e.numero_de_expediente'))}
                 ORDER BY d.fecha_carga DESC LIMIT ${tope}`, vals);
    })(),
    (() => {
      const vals = []; const sc = scopeExp(vals);
      return q1(`SELECT a.id, a.titulo, a.id_expediente, e.numero_de_expediente, to_char(a.fecha, 'YYYY-MM-DD') AS fecha
                 FROM actuaciones a
                 JOIN expediente e ON e.id = a.id_expediente
                 WHERE a.active AND e.active AND ${sc} ${ctx.cliente ? 'AND a.visible_cliente' : ''}
                   AND ${cond(vals, hay('a.titulo', 'a.descripcion', 'a.autoridad_emite', 'e.numero_de_expediente'))}
                 ORDER BY a.fecha DESC LIMIT ${tope}`, vals);
    })(),
    (() => {
      const vals = []; const sc = scopeExp(vals);
      return q1(`SELECT a.id, a.tipo_audiencia, a.id_expediente, e.numero_de_expediente,
                        to_char(a.fecha_programada, 'YYYY-MM-DD') AS fecha
                 FROM audiencias a
                 JOIN expediente e ON e.id = a.id_expediente
                 WHERE a.active AND e.active AND ${sc}
                   AND ${cond(vals, hay('a.tipo_audiencia', 'a.juzgado_o_autoridad', 'e.numero_de_expediente'))}
                 ORDER BY a.fecha_programada DESC LIMIT ${tope}`, vals);
    })(),
    soloStaff(() => {
      const vals = []; const sc = scopeExp(vals);
      return q1(`SELECT r.id, r.numero_radicado, r.organismo, r.id_expediente, e.numero_de_expediente
                 FROM expediente_radicado_publico r
                 JOIN expediente e ON e.id = r.id_expediente
                 WHERE r.active AND e.active AND ${sc}
                   AND ${cond(vals, hay('r.numero_radicado', 'r.organismo', 'e.numero_de_expediente'))}
                 ORDER BY r.created_at DESC LIMIT ${tope}`, vals);
    }),
    soloStaff(() => {
      const vals = [staffRolesNombres];
      return q1(`SELECT u.id, u.nombre, u.email, u.foto_url, string_agg(DISTINCT r.nombre, ', ') AS roles
                 FROM users u
                 JOIN user_rol ur ON ur.id_usuario = u.id
                 JOIN roles r ON r.id = ur.id_rol AND r.active = TRUE
                 WHERE u.active = TRUE AND u.email NOT LIKE '%@koop.internal' AND LOWER(r.nombre) = ANY($1::text[])
                   AND ${cond(vals, hay('u.nombre', 'u.email'))}
                 GROUP BY u.id ORDER BY u.nombre LIMIT ${tope}`, vals);
    }),
  ]);

  return {
    clientes: clientes.map((c) => ({
      tipo: 'cliente', id: c.id, titulo: c.nombre,
      subtitulo: [c.numero_documento && `${c.tipo_documento || 'Doc.'} ${c.numero_documento}`, c.email, c.telefono].filter(Boolean).join(' · '),
    })),
    expedientes: expedientes.map((e) => ({
      tipo: 'expediente', id: e.id, titulo: e.numero_de_expediente,
      subtitulo: [e.nombre_cliente, e.estado, e.juzgado].filter(Boolean).join(' · '),
    })),
    tareas: tareas.map((t) => ({
      tipo: 'tarea', id: t.id, id_expediente: t.id_expediente, titulo: t.titulo,
      subtitulo: [t.numero_de_expediente, t.estado, t.fecha && `vence ${t.fecha}`].filter(Boolean).join(' · '),
    })),
    documentos: documentos.map((d) => ({
      tipo: 'documento', id: d.id, id_expediente: d.id_expediente, titulo: d.titulo || d.nombre_archivo,
      subtitulo: [d.numero_de_expediente, d.tipo].filter(Boolean).join(' · '),
    })),
    actuaciones: actuaciones.map((a) => ({
      tipo: 'actuacion', id: a.id, id_expediente: a.id_expediente, titulo: a.titulo,
      subtitulo: [a.numero_de_expediente, a.fecha].filter(Boolean).join(' · '),
    })),
    audiencias: audiencias.map((a) => ({
      tipo: 'audiencia', id: a.id, id_expediente: a.id_expediente, titulo: a.tipo_audiencia,
      subtitulo: [a.numero_de_expediente, a.fecha].filter(Boolean).join(' · '),
    })),
    radicados: radicados.map((r) => ({
      tipo: 'radicado', id: r.id, id_expediente: r.id_expediente, titulo: r.numero_radicado,
      subtitulo: [r.organismo, r.numero_de_expediente].filter(Boolean).join(' · '),
    })),
    equipo: equipo.map((u) => ({
      tipo: 'equipo', id: u.id, titulo: u.nombre, foto_url: u.foto_url,
      subtitulo: [u.roles, u.email].filter(Boolean).join(' · '),
    })),
  };
}

module.exports = { buscar };
