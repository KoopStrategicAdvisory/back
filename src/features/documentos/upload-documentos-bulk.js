'use strict';
const { visibleParaElCliente } = require('../../services/visibilidadDocumento');
const multer  = require('multer');
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { documentos, expedientes } = require('../../repositories');
const { uploadBuffer, documentoPrefix } = require('../../services/s3');
const { contarPaginasPdf, esPdf } = require('../../services/pdfPaginas');
const { nombreArchivoUtf8 } = require('../../utils/nombreArchivo');
const { assertCabeAlmacenamiento } = require('../../services/consumoPlan');
const { registrar } = require('../../services/metricasNegocio');

// Subida en lote: en expedientes grandes, subir de a un documento a la vez
// (POST / con un solo 'file') es lento. Aqui se manda un lote de archivos
// bajo el mismo campo 'files' y comparten el resto de metadata (tipo,
// descripcion, fecha, visibilidad) — el titulo de cada uno sale de su propio
// nombre de archivo, no tiene sentido compartir un solo titulo entre varios.
//
// Tope por peticion: el front parte los lotes grandes (30, 100 archivos...) en
// tandas pequenas y las manda una tras otra (ver createDocumentosBulk en el
// front), asi ninguna peticion queda gigante en memoria ni se pasa del tiempo
// limite. Si alguien manda mas de este tope, recibe un 400 claro (no un 500).
const MAX_ARCHIVOS_POR_PETICION = 20;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: MAX_ARCHIVOS_POR_PETICION },
});

const rules = [
  body('id_expediente').isInt({ min: 1 }).withMessage('id_expediente requerido.'),
  body('id_tipo_documento').isInt({ min: 1 }).withMessage('El tipo de documento es requerido.'),
];

function sanitizeFileName(name) {
  return String(name || 'archivo')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 180);
}

async function handler(req, res, next) {
  try {
    if (!req.files || !req.files.length) throw new AppError(400, 'Al menos un archivo es requerido.');

    const idExpediente = Number(req.body.id_expediente);
    const expediente = await expedientes.findById(idExpediente);
    if (!expediente) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, expediente.id_usuario)) return;
    const idTipoDocumento = Number(req.body.id_tipo_documento);
    const idEtapa = req.body.id_expediente_etapa ? Number(req.body.id_expediente_etapa) : undefined;
    const descripcion = req.body.descripcion || undefined;
    const fechaDocumento = req.body.fecha_documento || undefined;
    const visibilidadCliente = visibleParaElCliente(req.body.visibilidad_cliente);
    const prefix = documentoPrefix(expediente.numero_de_expediente);

    const creados = [];
    const errores = [];
    // Cada archivo se sube y registra por separado — si uno falla a mitad del
    // lote (p.ej. un timeout de red), no se pierde el resto que ya quedo
    // subido; el que fallo se reporta aparte para reintentarlo solo.
    for (const file of req.files) {
      try {
        // Cada archivo ya registrado cuenta en el consumo, así que el que no quepa se reporta aparte.
        await assertCabeAlmacenamiento(file.size);
        const nombreOriginal = nombreArchivoUtf8(file.originalname);
        const safeName = sanitizeFileName(nombreOriginal);
        const key = `${prefix}/${Date.now()}-${safeName}`;
        await uploadBuffer({
          key,
          body: file.buffer,
          contentType: file.mimetype,
          metadata: { id_expediente: String(idExpediente), subido_por: String(req.user.sub) },
        });
        const row = await documentos.create({
          id_expediente: idExpediente,
          id_tipo_documento: idTipoDocumento,
          id_expediente_etapa: idEtapa,
          nombre_archivo: nombreOriginal,
          titulo: nombreOriginal,
          descripcion,
          url_storage: key,
          mime_type: file.mimetype,
          tamano_bytes: file.size,
          fecha_documento: fechaDocumento,
          visibilidad_cliente: visibilidadCliente,
          num_paginas: esPdf({ mime_type: file.mimetype, nombre_archivo: nombreOriginal }) ? await contarPaginasPdf(file.buffer) : null,
        }, req.user.sub);
        registrar.subida(file.size);
        creados.push(row);
      } catch (e) {
        errores.push({ nombre_archivo: nombreArchivoUtf8(file.originalname), message: e.message });
      }
    }

    res.status(creados.length ? 201 : 400).json({ creados, errores });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/bulk',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), upload.array('files', MAX_ARCHIVOS_POR_PETICION), ...rules, validate],
  handler,
  MAX_ARCHIVOS_POR_PETICION,
};
