'use strict';
/**
 * Importa UNA norma desde el archivo ".doc" que leyes.co ofrece para descargar gratis
 * (en realidad es HTML con un artículo detrás de otro) y la deja como JSON dentro del repo:
 *   src/data/normas/<archivo>.json
 *
 * NO toca ninguna base de datos. El JSON lo carga el backend al arrancar (repositories/normas.js).
 *
 * Uso (desde C:\Workspace\koop\back):
 *   node scripts/normas/importar-doc-leyes-co.cjs <id-descarga> <slug> <codigo> "<nombre>" "<ley>" [archivo]
 * Ejemplo:
 *   node scripts/normas/importar-doc-leyes-co.cjs 2305 codigo_general_del_proceso CGP "Código General del Proceso" "Ley 1564 de 2012" cgp
 *
 * El id de descarga sale del enlace "Descargar gratis … (.doc)" de la página de cada código
 * (https://leyes.co/<slug>.htm -> /download.php?id=NNNN). Es UNA sola petición por código; el
 * archivo queda en caché (scripts/normas/.cache/docs) y no se vuelve a pedir.
 */
const fs = require('fs');
const path = require('path');

const [, , idDescarga, slug, codigo, nombre, ley, archivoArg] = process.argv;
if (!idDescarga || !slug || !codigo || !nombre || !ley) {
  console.error('Uso: node scripts/normas/importar-doc-leyes-co.cjs <id-descarga> <slug> <codigo> "<nombre>" "<ley>" [archivo]');
  process.exit(1);
}
const archivo = archivoArg || codigo.toLowerCase();
const BASE = 'https://leyes.co';
const UA = 'KOOP-biblioteca-juridica/1.0 (importacion unica, uso interno)';
const CACHE = path.join(__dirname, '.cache', 'docs');
const SALIDA = path.join(__dirname, '..', '..', 'src', 'data', 'normas', `${archivo}.json`);
fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(path.dirname(SALIDA), { recursive: true });

const ENTIDADES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', ordm: 'º', ordf: 'ª', deg: '°', sect: '§', iexcl: '¡', iquest: '¿', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', frac12: '½' };
for (const v of 'aeiou') {
  ENTIDADES[`${v}acute`] = (`${v}\u0301`).normalize('NFC');
  ENTIDADES[`${v.toUpperCase()}acute`] = (`${v.toUpperCase()}\u0301`).normalize('NFC');
}
function decodificar(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-zA-Z0-9]+);/g, (m, n) => (n in ENTIDADES ? ENTIDADES[n] : m));
}
function textoDeHtml(html) {
  return decodificar(
    html
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|tr)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t\u00a0]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function leerDoc() {
  const f = path.join(CACHE, `${codigo}.html`);
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  console.log(`Descargando el .doc de ${nombre} (una petición)…`);
  const r = await fetch(`${BASE}/download.php?id=${idDescarga}`, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = await r.text();
  if (!/<center>/i.test(html)) throw new Error('La descarga no tiene el formato esperado.');
  fs.writeFileSync(f, html);
  return html;
}

// Nivel de un encabezado: Libro/Parte (1) > Título (2) > Capítulo/Subtítulo (3) > Sección (4)
function nivelDe(texto) {
  const t = texto.toUpperCase();
  if (/^(LIBRO|PARTE)\b/.test(t)) return 1;
  if (/^T[IÍ]TULO\b/.test(t)) return 2;
  if (/^(CAP[IÍ]TULO|SUBT[IÍ]TULO)\b/.test(t)) return 3;
  if (/^SECCI[OÓ]N\b/.test(t)) return 4;
  return 0;
}

const numeroDeArticulo = (s) => String(s).replace(/o$/i, '').toUpperCase();
// En leyes.co 1o..9o llevan "o"; el resto no.
const slugArticulo = (n) => (/^[1-9]$/.test(n) ? `${n}o` : n.toLowerCase());

(async () => {
  const html = await leerDoc();
  const re = /<center>([\s\S]*?)<\/center>/g;
  const bloques = [];
  let ultimo = 0;
  let actual = null;
  let m;
  const pila = []; // encabezados vigentes por nivel
  while ((m = re.exec(html))) {
    if (actual) actual.cuerpoHtml = html.slice(ultimo, m.index);
    ultimo = re.lastIndex;
    const interior = m[1];
    if (/<b>\s*Art[ií]culo\s/i.test(interior)) {
      actual = { cabecera: textoDeHtml(interior), seccion: pila.filter(Boolean).join(' › ') || null };
      bloques.push(actual);
    } else {
      actual = null;
      const plano = textoDeHtml(interior).replace(/\n+/g, ' ');
      // A veces vienen pegados ("…ORDINARIOTÍTULO ÚNICO…"): se parte donde empieza cada palabra clave.
      const piezas = plano.split(/(?=(?:LIBRO|PARTE|T[IÍ]TULO|SUBT[IÍ]TULO|CAP[IÍ]TULO|CAPITULO|SECCI[OÓ]N) [A-ZÁÉÍÓÚ0-9])/).map((p) => p.trim()).filter(Boolean);
      for (const enc of piezas) {
        const nivel = nivelDe(enc);
        if (nivel) { pila.length = nivel - 1; pila[nivel - 1] = enc; }
      }
    }
  }
  if (actual) actual.cuerpoHtml = html.slice(ultimo);

  const articulos = [];
  const vistos = new Map();
  const avisos = [];
  for (const b of bloques) {
    const mc = b.cabecera.match(/^Art[ií]culo\s+(\S+?)\.?(?:\s+([\s\S]*))?$/i);
    if (!mc) { avisos.push(`cabecera rara: ${b.cabecera.slice(0, 50)}`); continue; }
    let numero = numeroDeArticulo(mc[1]);
    let titulo = (mc[2] || '').replace(/\s+/g, ' ').trim() || null;
    // "Artículo 397 A. Alimentos…" es el artículo 397A: la letra viene separada del número.
    const sufijo = titulo && /^\d+$/.test(numero) ? titulo.match(/^([A-Z])\.(?:\s+(.*))?$/) : null;
    if (sufijo) { numero += sufijo[1]; titulo = sufijo[2] || null; }
    if (vistos.has(numero)) { const n = vistos.get(numero) + 1; vistos.set(numero, n); avisos.push(`artículo ${numero} repetido -> ${numero}-${n}`); numero = `${numero}-${n}`; } else vistos.set(numero, 1);
    let texto = textoDeHtml(b.cuerpoHtml || '')
      .split('\n')
      .filter((l) => !/^Gacetas Asamblea Constituyente/i.test(l.trim()))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!texto) texto = '(Sin texto en la fuente.)';
    const rotulo = `${titulo || ''} ${texto.slice(0, 160)}`.toLowerCase();
    articulos.push({
      numero,
      orden: articulos.length + 1,
      titulo,
      texto,
      vigencia: /\b(derogad[oa]|suprimid[oa]|inexequible)\b/.test(rotulo) ? 'derogado' : 'vigente',
      seccion: b.seccion,
      url: `${BASE}/${slug}/${slugArticulo(numero.replace(/-\d+$/, ''))}.htm`,
    });
  }

  const indice = await fetch(`${BASE}/${slug}.htm`, { headers: { 'User-Agent': UA } }).then((r) => r.text()).catch(() => '');
  const vigenciaSitio = (indice.match(/id="law_valid">([^<]*)</) || [])[1]?.trim() || null;

  const salida = {
    codigo, nombre, ley,
    fuente: `${BASE}/${slug}.htm`,
    fuente_nombre: 'leyes.co (recopilación no oficial — verificar en la fuente oficial antes de citar)',
    vigencia_sitio: vigenciaSitio,
    importado_el: new Date().toISOString().slice(0, 10),
    articulos,
  };
  fs.writeFileSync(SALIDA, JSON.stringify(salida, null, 1));
  const conSeccion = articulos.filter((a) => a.seccion).length;
  console.log(`${codigo}: ${articulos.length} artículos (${conSeccion} con libro/título/capítulo) -> ${path.relative(process.cwd(), SALIDA)}`);
  if (avisos.length) console.log(`  Avisos (${avisos.length}): ${avisos.slice(0, 8).join('; ')}`);
})().catch((e) => { console.error(e); process.exit(1); });
