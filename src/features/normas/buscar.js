'use strict';
const { authenticate } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const { normas } = require('../../repositories');
const { interpretar } = require('../../utils/consultaNorma');

const MAX_FRAGMENTO = 260;

// Un trozo corto del artículo alrededor de la primera palabra buscada (para la lista de resultados).
function fragmento(texto, q) {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
  if (limpio.length <= MAX_FRAGMENTO) return limpio;
  const palabra = String(q || '').split(' ').find((p) => p.length > 3);
  const pos = palabra ? limpio.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(palabra) : -1;
  const ini = Math.max(0, (pos < 0 ? 0 : pos) - 60);
  return `${ini > 0 ? '…' : ''}${limpio.slice(ini, ini + MAX_FRAGMENTO)}…`;
}

const resumir = (a, q) => ({
  codigo: a.codigo, norma: a.norma_nombre, ley: a.ley, numero: a.numero, titulo: a.titulo,
  vigencia: a.vigencia, url: a.url, fragmento: fragmento(a.texto, q),
});

// GET /api/normas/buscar?q=cgp 351
// Entiende "cgp 351", "artículo 50", "ley 361 art 26", "código civil" o palabras sueltas.
async function handler(req, res, next) {
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const limite = Math.min(Number(req.query.limit) || 15, 50);
    const interpretacion = interpretar(q, await normas.aliasIndex());
    let articulos = [];
    let normasEncontradas = [];

    switch (interpretacion.tipo) {
      case 'articulo': {
        // "cp" puede ser el Código Penal o la Constitución: se muestran todas las que existan.
        const filas = [];
        for (const codigo of interpretacion.codigos?.length ? interpretacion.codigos : [interpretacion.codigo]) {
          if (interpretacion.hasta) filas.push(...await normas.rango(codigo, interpretacion.desde, interpretacion.hasta));
          else { const a = await normas.articulo(codigo, interpretacion.desde); if (a) filas.push(a); }
        }
        articulos = filas.map((a) => resumir(a, ''));
        break;
      }
      case 'articulo_cualquiera':
        articulos = (await normas.porNumero(interpretacion.numero)).map((a) => resumir(a, ''));
        break;
      case 'norma': {
        for (const codigo of interpretacion.codigos?.length ? interpretacion.codigos : [interpretacion.codigo]) {
          const n = await normas.obtenerNorma(codigo);
          if (n) normasEncontradas.push(n);
        }
        break;
      }
      case 'texto':
        articulos = (await normas.buscarTexto(interpretacion.q, { limite, codigo: req.query.codigo ? String(req.query.codigo).slice(0, 40) : undefined })).map((a) => resumir(a, interpretacion.q));
        break;
      default: break;
    }
    res.json({ q, interpretacion, articulos, normas: normasEncontradas });
  } catch (err) { next(err); }
}

module.exports = { method: 'GET', path: '/buscar', middleware: [authenticate, requireStaff], handler };
