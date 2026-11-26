'use strict';
const AppError = require('../errors/AppError');

// Errores de la base de datos que en realidad son "el dato que mandaste no sirve":
// antes todos salian como un 500 "Error interno" que no le dice nada a quien
// usa la pantalla (ni a quien la programa).
const ERRORES_DE_DATOS = {
  '23514': 'Algún dato tiene un valor que no está permitido.',      // CHECK
  '23502': 'Falta un dato obligatorio.',                             // NOT NULL
  '22P02': 'Algún dato tiene un formato no válido.',                 // texto donde iba un numero, etc.
  '22007': 'Alguna fecha o formato de hora no es válido.',
  '22008': 'Alguna fecha o formato de hora no es válido.',
  '22003': 'Algún número está fuera del rango permitido.',
  '22001': 'Algún texto es demasiado largo.',
};

const MENSAJES_MULTER = {
  LIMIT_FILE_SIZE: 'Un archivo supera el tamaño máximo permitido (25 MB).',
  LIMIT_FILE_COUNT: 'Se enviaron demasiados archivos en una sola tanda (máximo 20).',
  LIMIT_UNEXPECTED_FILE: 'Se enviaron demasiados archivos o en un campo no esperado.',
  LIMIT_PART_COUNT: 'La subida trae demasiadas partes.',
  LIMIT_FIELD_COUNT: 'La subida trae demasiados campos.',
};

module.exports = (err, req, res, next) => {
  if (err instanceof AppError)
    return res.status(err.status).json({ message: err.message });

  if (err.code === '23505')
    return res.status(409).json({ message: 'El registro ya existe.' });

  if (err.code === '23503')
    return res.status(409).json({ message: 'Referencia a registro inexistente.' });

  if (ERRORES_DE_DATOS[err.code])
    return res.status(400).json({ message: ERRORES_DE_DATOS[err.code] });

  // Errores de multer (subida de archivos): antes salian como 500 "Error
  // interno" y la pantalla no sabia que decir (p.ej. un lote de mas de 20).
  if (err.name === 'MulterError') {
    const msg = MENSAJES_MULTER[err.code] || 'No se pudo recibir el archivo.';
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ message: msg, code: err.code });
  }

  // JSON mal formado en el cuerpo de la peticion.
  if (err.type === 'entity.parse.failed')
    return res.status(400).json({ message: 'El cuerpo de la petición no es un JSON válido.' });

  console.error(err);
  res.status(500).json({ message: 'Error interno del servidor.' });
};
