'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { documentos } = require('../../repositories');
const { getObjectBuffer } = require('../../services/s3');
const { contarPaginasPdf } = require('../../services/pdfPaginas');

// Cuenta las paginas de los PDFs que se subieron antes de que se guardaran al
// subirlos (documentos.num_paginas NULL), de a un lote por llamada — la
// pantalla de Expedientes la repite hasta que no queden. Lee cada PDF de S3
// una sola vez; uno ilegible se deja en 0 paginas para no reintentarlo siempre.
const LOTE = 15;

async function handler(req, res, next) {
  try {
    const pendientes = await documentos.findPdfsSinPaginas(LOTE);
    let contados = 0;
    let ilegibles = 0;
    for (const doc of pendientes) {
      let paginas = null;
      try {
        paginas = await contarPaginasPdf(await getObjectBuffer({ key: doc.url_storage }));
      } catch (e) {
        console.error('[DOCUMENTOS] no se pudo leer el PDF', doc.id, e.message);
      }
      if (paginas == null) ilegibles += 1; else contados += 1;
      await documentos.setNumPaginas(doc.id, paginas ?? 0);
    }
    res.json({ contados, ilegibles, restantes: await documentos.countPdfsSinPaginas() });
  } catch (err) { next(err); }
}

module.exports = { method: 'POST', path: '/contar-paginas', middleware: [authenticate, requireRoles('admin')], handler };
