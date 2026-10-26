'use strict';
const { PDFDocument } = require('pdf-lib');

// Paginas de un PDF a partir de su contenido. null si no es un PDF legible
// (corrupto, protegido de forma que no se pueda abrir...) — nunca lanza: un
// PDF raro no debe impedir que el documento se suba.
async function contarPaginasPdf(buffer) {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

function esPdf({ mime_type, nombre_archivo }) {
  return mime_type === 'application/pdf' || /\.pdf$/i.test(String(nombre_archivo || ''));
}

module.exports = { contarPaginasPdf, esPdf };
