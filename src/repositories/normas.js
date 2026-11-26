'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDb, withUser } = require('../db/client');
const { normalizar, aliasDeLey } = require('../utils/consultaNorma');
const catalogo = require('../utils/catalogoNormas');

const CARPETA = path.join(__dirname, '..', 'data', 'normas');

// ── Carga de los archivos JSON a la base ─────────────────────────────────────
// Solo vuelve a escribir una norma si su archivo cambió (se compara un hash), así que
// reiniciar el backend es barato.
async function cargarDesdeArchivos({ carpeta = CARPETA, log = console.log } = {}) {
  if (!fs.existsSync(carpeta)) return { cargadas: [], sinCambios: [] };
  const db = await getDb();
  const cargadas = [];
  const sinCambios = [];
  for (const archivo of fs.readdirSync(carpeta).filter((f) => f.endsWith('.json') && !f.startsWith('_'))) {
    const crudo = fs.readFileSync(path.join(carpeta, archivo), 'utf8');
    const hash = crypto.createHash('sha256').update(crudo).digest('hex');
    const norma = JSON.parse(crudo);
    const cat = catalogo[norma.codigo] || {};
    const alias = [...new Set([...(cat.alias || []), ...aliasDeLey(norma.ley), normalizar(norma.nombre), normalizar(norma.codigo)])].filter(Boolean);

    const { rows } = await db.query('SELECT id, hash FROM normas WHERE codigo = $1', [norma.codigo]);
    if (rows[0]?.hash === hash) { sinCambios.push(norma.codigo); continue; }

    try {
      await withUser(null, async (tx) => {
      let idNorma = rows[0]?.id;
      if (idNorma) {
        await tx.query(
          `UPDATE normas SET nombre=$2, ley=$3, tipo=$4, alias=$5, prioridad=$6, fuente=$7, fuente_nombre=$8,
                  vigencia_sitio=$9, importado_el=$10, hash=$11, total_articulos=$12, updated_at=now() WHERE id=$1`,
          [idNorma, norma.nombre, norma.ley, cat.tipo || 'codigo', alias, cat.prioridad ?? 100, norma.fuente, norma.fuente_nombre,
            norma.vigencia_sitio, norma.importado_el, hash, norma.articulos.length]
        );
        await tx.query('DELETE FROM normas_articulos WHERE id_norma = $1', [idNorma]);
      } else {
        const ins = await tx.query(
          `INSERT INTO normas (codigo, nombre, ley, tipo, alias, prioridad, fuente, fuente_nombre, vigencia_sitio, importado_el, hash, total_articulos)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [norma.codigo, norma.nombre, norma.ley, cat.tipo || 'codigo', alias, cat.prioridad ?? 100, norma.fuente, norma.fuente_nombre,
            norma.vigencia_sitio, norma.importado_el, hash, norma.articulos.length]
        );
        idNorma = ins.rows[0].id;
      }
      for (const a of norma.articulos) {
        // Los buscadores de texto ignoran tildes: se indexa la versión sin ellas.
        const indexable = `${normalizar(a.titulo)} ${normalizar(a.texto)}`;
        await tx.query(
          `INSERT INTO normas_articulos (id_norma, numero, orden, titulo, texto, vigencia, url, busqueda)
           VALUES ($1,$2,$3,$4,$5,$6,$7, to_tsvector('spanish', $8))
           ON CONFLICT (id_norma, numero) DO NOTHING`,
          [idNorma, String(a.numero).toUpperCase(), a.orden, a.titulo || null, a.texto, a.vigencia || 'vigente', a.url || null, indexable]
        );
      }
      });
      cargadas.push(`${norma.codigo} (${norma.articulos.length})`);
    } catch (e) {
      log(`[normas] No se pudo cargar ${norma.codigo}: ${e.message}`);
    }
  }
  if (cargadas.length) log(`[normas] Cargadas: ${cargadas.join(', ')}`);
  return { cargadas, sinCambios };
}

// ── Consultas ────────────────────────────────────────────────────────────────
const COLS_NORMA = 'codigo, nombre, ley, tipo, fuente, fuente_nombre, vigencia_sitio, importado_el, total_articulos';

async function listar() {
  const db = await getDb();
  const { rows } = await db.query(`SELECT ${COLS_NORMA} FROM normas ORDER BY prioridad, nombre`);
  return rows;
}

// Para entender lo que se escribe: código + alias de cada norma.
async function aliasIndex() {
  const db = await getDb();
  const { rows } = await db.query('SELECT codigo, alias FROM normas');
  return rows;
}

async function obtenerNorma(codigo) {
  const db = await getDb();
  const { rows } = await db.query(`SELECT ${COLS_NORMA} FROM normas WHERE codigo = $1`, [String(codigo).toUpperCase()]);
  return rows[0] ?? null;
}

const COLS_ART = 'a.numero, a.orden, a.titulo, a.texto, a.vigencia, a.url, n.codigo, n.nombre AS norma_nombre, n.ley, n.fuente_nombre, n.vigencia_sitio, n.importado_el';

async function articulo(codigo, numero) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT ${COLS_ART},
            (SELECT p.numero FROM normas_articulos p WHERE p.id_norma = a.id_norma AND p.orden < a.orden ORDER BY p.orden DESC LIMIT 1) AS anterior,
            (SELECT s.numero FROM normas_articulos s WHERE s.id_norma = a.id_norma AND s.orden > a.orden ORDER BY s.orden ASC LIMIT 1) AS siguiente
       FROM normas_articulos a JOIN normas n ON n.id = a.id_norma
      WHERE n.codigo = $1 AND a.numero = $2`,
    [String(codigo).toUpperCase(), String(numero).toUpperCase()]
  );
  return rows[0] ?? null;
}

// Del artículo `desde` al `hasta`, según el orden dentro de la norma (máximo 60).
async function rango(codigo, desde, hasta) {
  const db = await getDb();
  const a = await articulo(codigo, desde);
  const b = await articulo(codigo, hasta);
  if (!a || !b) return [];
  const [min, max] = a.orden <= b.orden ? [a.orden, b.orden] : [b.orden, a.orden];
  const { rows } = await db.query(
    `SELECT ${COLS_ART} FROM normas_articulos a JOIN normas n ON n.id = a.id_norma
      WHERE n.codigo = $1 AND a.orden BETWEEN $2 AND $3 ORDER BY a.orden LIMIT 60`,
    [String(codigo).toUpperCase(), min, max]
  );
  return rows;
}

// El mismo número en todas las normas (la Constitución primero, luego por prioridad).
async function porNumero(numero) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT ${COLS_ART} FROM normas_articulos a JOIN normas n ON n.id = a.id_norma
      WHERE a.numero = $1 ORDER BY n.prioridad, n.nombre`,
    [String(numero).toUpperCase()]
  );
  return rows;
}

// Búsqueda por contenido (todas las palabras), la más relevante primero.
async function buscarTexto(q, { limite = 15, codigo } = {}) {
  const db = await getDb();
  const consulta = normalizar(q);
  if (!consulta) return [];
  const vals = [consulta, Math.min(Number(limite) || 15, 50)];
  let filtro = '';
  if (codigo) { vals.push(String(codigo).toUpperCase()); filtro = `AND n.codigo = $${vals.length}`; }
  const { rows } = await db.query(
    `SELECT ${COLS_ART}, ts_rank(a.busqueda, plainto_tsquery('spanish', $1)) AS relevancia
       FROM normas_articulos a JOIN normas n ON n.id = a.id_norma
      WHERE a.busqueda @@ plainto_tsquery('spanish', $1) ${filtro}
      ORDER BY relevancia DESC, n.prioridad, a.orden LIMIT $2`,
    vals
  );
  return rows;
}

async function indice(codigo) {
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT a.numero, a.titulo, a.vigencia FROM normas_articulos a JOIN normas n ON n.id = a.id_norma
      WHERE n.codigo = $1 ORDER BY a.orden`,
    [String(codigo).toUpperCase()]
  );
  return rows;
}

module.exports = { cargarDesdeArchivos, listar, aliasIndex, obtenerNorma, articulo, rango, porNumero, buscarTexto, indice };
