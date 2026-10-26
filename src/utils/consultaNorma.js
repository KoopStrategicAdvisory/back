'use strict';
/**
 * Entiende lo que la gente escribe en el buscador para encontrar normas.
 *
 *   "cgp 351"                        -> artículo 351 del CGP
 *   "CGP351" / "c.g.p. art. 351"     -> lo mismo
 *   "artículo 351 del código general del proceso"
 *   "ley 361 art 26" / "art 26 ley 361 de 1997"
 *   "cgp 351 al 355"                 -> rango
 *   "artículo 50" (sin código)       -> ese número en todas las normas
 *   "código civil" / "cgp"           -> la norma completa
 *   "estabilidad laboral reforzada"  -> búsqueda por contenido
 *
 * Es lógica pura (sin base de datos): recibe la lista de normas conocidas con sus alias.
 */

// minúsculas, sin tildes, signos fuera, espacios únicos; separa "cgp351" -> "cgp 351"
function normalizar(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/n̈/g, 'n')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z]{4,})/g, '$1 $2')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

const NUMERO = '\\d{1,4}(?:[a-z]{1,2})?(?:-\\d{1,3})?';
const RE_NUMERO = new RegExp(`^${NUMERO}$`);
const RE_RANGO = new RegExp(`^(${NUMERO})\\s+(?:al|a|hasta)\\s+(${NUMERO})$`);
const PREFIJO_ARTICULO = /^(?:articulos?|arts?)\s+/;
const COLA = /\s+(?:de la|del|de|en el|en la|en)$/;

function leerNumeros(resto) {
  const r = resto.replace(PREFIJO_ARTICULO, '').trim();
  if (RE_NUMERO.test(r)) return { desde: r.toUpperCase() };
  const m = r.match(RE_RANGO);
  if (m) return { desde: m[1].toUpperCase(), hasta: m[2].toUpperCase() };
  return null;
}

/**
 * @param {string} q
 * @param {Array<{codigo:string, alias:string[]}>} normas  alias ya normalizados
 */
function interpretar(q, normas = []) {
  const t = normalizar(q);
  if (!t) return { tipo: 'vacio' };

  // Todos los alias, del más largo al más corto (así "codigo penal militar" gana a "codigo penal").
  const alias = [];
  for (const n of normas) for (const a of n.alias || []) if (a) alias.push({ a, codigo: n.codigo });
  alias.sort((x, y) => y.a.length - x.a.length);

  // Un mismo alias puede ser de varias normas ("cp" = Código Penal o Constitución Política).
  const codigosDe = (a) => [...new Set(alias.filter((x) => x.a === a).map((x) => x.codigo))];

  // 1) El alias va primero: "cgp 351", "ley 361 art 26"
  for (const { a, codigo } of alias) {
    if (t === a) return { tipo: 'norma', codigo, codigos: codigosDe(a) };
    if (t.startsWith(`${a} `)) {
      const n = leerNumeros(t.slice(a.length).trim());
      if (n) return { tipo: 'articulo', codigo, codigos: codigosDe(a), ...n };
    }
  }
  // 2) El alias va al final: "articulo 351 del codigo general del proceso"
  for (const { a, codigo } of alias) {
    if (t.endsWith(` ${a}`)) {
      const resto = t.slice(0, -a.length).trim().replace(COLA, '').trim();
      const n = leerNumeros(resto);
      if (n) return { tipo: 'articulo', codigo, codigos: codigosDe(a), ...n };
    }
  }
  // 3) "articulo 50" sin decir de qué norma
  const sinCodigo = t.match(new RegExp(`^(?:articulos?|arts?)\\s+(${NUMERO})$`));
  if (sinCodigo) return { tipo: 'articulo_cualquiera', numero: sinCodigo[1].toUpperCase() };

  // 4) Cualquier otra cosa: búsqueda por contenido (si es lo bastante larga)
  if (t.length >= 3 && !/^\d+$/.test(t)) return { tipo: 'texto', q: t };
  return { tipo: 'vacio' };
}

// "Ley 1564 de 2012" -> ["ley 1564", "ley 1564 de 2012", "l 1564"]
function aliasDeLey(ley) {
  const m = normalizar(ley).match(/^ley (\d+)(?: de (\d{4}))?/);
  if (!m) return [];
  const salida = [`ley ${m[1]}`, `l ${m[1]}`];
  if (m[2]) salida.push(`ley ${m[1]} de ${m[2]}`);
  return salida;
}

module.exports = { normalizar, interpretar, aliasDeLey, leerNumeros };
