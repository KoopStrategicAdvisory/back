'use strict';
// Purga de la papelera: borra de S3 los archivos de documentos eliminados (o
// de expedientes eliminados) hace mas de PAPELERA_DIAS dias (30 por defecto).
//
// Orden, para no dejar nada inconsistente en silencio:
//   1. DeleteObject en S3 con la misma key con la que se subio (url_storage,
//      p. ej. documentos/KOOP-2026-7/1791498892229-archivo.pdf).
//   2. Solo si S3 respondio bien, se anota fecha_purga en el registro.
// Si S3 falla, se registra el error y el documento queda igual: la purga del
// dia siguiente lo reintenta. Si falla el paso 2 despues del 1, el reintento
// vuelve a pedir el borrado (DeleteObject de una key que ya no existe no es
// error en S3) y entonces si anota la fecha. El registro nunca se borra.
const { documentos } = require('../repositories');
const s3 = require('./s3');

function diasPapelera() {
  const n = Number(process.env.PAPELERA_DIAS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 30;
}

async function purgarPapelera({ dias = diasPapelera(), lote = 200, maxLotes = 50 } = {}) {
  const resultado = { dias, purgados: 0, errores: 0, fallidos: [] };
  let despuesDeId = 0; // cursor: los que fallan no bloquean a los siguientes
  for (let i = 0; i < maxLotes; i++) {
    const pendientes = await documentos.findParaPurgar({ dias, despuesDeId, limit: lote });
    if (!pendientes.length) break;
    for (const doc of pendientes) {
      despuesDeId = Math.max(despuesDeId, Number(doc.id));
      try {
        await s3.deleteObject({ key: doc.url_storage });
      } catch (e) {
        resultado.errores++;
        resultado.fallidos.push({ id: doc.id, key: doc.url_storage, error: e?.message || String(e) });
        console.error(`[PAPELERA] no se pudo borrar de S3 el documento ${doc.id} (${doc.url_storage}):`, e?.message || e);
        continue;
      }
      try {
        await documentos.marcarPurgado(doc.id);
        resultado.purgados++;
      } catch (e) {
        resultado.errores++;
        resultado.fallidos.push({ id: doc.id, key: doc.url_storage, error: e?.message || String(e) });
        console.error(`[PAPELERA] el archivo ${doc.url_storage} se borro de S3 pero no se pudo anotar en la base; se reintenta mañana:`, e?.message || e);
      }
    }
    if (pendientes.length < lote) break;
  }
  return resultado;
}

module.exports = { purgarPapelera, diasPapelera };
