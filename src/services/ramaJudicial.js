'use strict';
const axios = require('axios');

// API publica real detras del formulario de "Consulta de Procesos Nacional
// Unificada" de la Rama Judicial (https://consultaprocesos.ramajudicial.gov.co) —
// no requiere login ni captcha, a diferencia de Fiscalia, SIUGJ, etc. Se
// encontro inspeccionando las llamadas que hace el propio sitio al buscar
// por numero de radicacion.
const BASE = 'https://consultaprocesos.ramajudicial.gov.co:448/api/v2';
const TIMEOUT_MS = 15000;

function client() {
  return axios.create({
    baseURL: BASE,
    timeout: TIMEOUT_MS,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KoopStrategicAdvisory/1.0)' },
  });
}

// Un mismo radicado puede devolver VARIOS procesos (por ejemplo el que se radicó primero y el que quedó después de un
// traslado o reparto). Siempre se quiere el más reciente: el de la última actuación más nueva; si empatan, el de
// fecha de proceso más nueva. Un proceso sin fechas queda de último.
const aMs = (s) => { const t = s ? Date.parse(s) : NaN; return Number.isNaN(t) ? 0 : t; };
function elegirProcesoMasReciente(procesos) {
  const lista = (Array.isArray(procesos) ? procesos : []).filter(Boolean);
  if (lista.length <= 1) return lista[0] ?? null;
  return [...lista].sort((a, b) => (aMs(b.fechaUltimaActuacion) - aMs(a.fechaUltimaActuacion)) || (aMs(b.fechaProceso) - aMs(a.fechaProceso)))[0];
}

// Busca el proceso por su numero de radicacion (23 digitos, el radicado publico unificado). SoloActivos=false trae
// el proceso aunque ya no tenga actuaciones en los ultimos 30 dias — no queremos perder de vista un caso solo porque
// lleva un tiempo quieto. Si hay varios procesos con ese radicado (y varias paginas), se devuelve el MAS RECIENTE.
const MAX_PAGINAS = 5;
async function buscarPorRadicado(numeroRadicado) {
  const todos = [];
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina += 1) {
    const { data } = await client().get('/Procesos/Consulta/NumeroRadicacion', {
      params: { numero: numeroRadicado, SoloActivos: false, pagina },
    });
    todos.push(...(Array.isArray(data?.procesos) ? data.procesos : []));
    const paginas = Number(data?.paginacion?.cantidadPaginas) || 1;
    if (pagina >= paginas) break;
  }
  return elegirProcesoMasReciente(todos);
}

// El endpoint de actuaciones ya devuelve la lista ordenada con la mas
// reciente primero (confirmado contra un radicado real). Se toma solo esa
// para comparar si hubo novedad desde la ultima verificacion.
// Toda la lista de actuaciones del proceso (la más reciente primero): de ahí sale el historial del portal que se guarda
// en radicado_actuacion_externa, y la primera es la "última actuación".
async function actuaciones(idProceso) {
  const { data } = await client().get(`/Proceso/Actuaciones/${idProceso}`);
  return Array.isArray(data?.actuaciones) ? data.actuaciones : [];
}

async function ultimaActuacion(idProceso) {
  return (await actuaciones(idProceso))[0] ?? null;
}

module.exports = { buscarPorRadicado, actuaciones, ultimaActuacion, elegirProcesoMasReciente };
