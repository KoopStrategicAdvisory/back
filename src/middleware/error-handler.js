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

module.exports = (err, req, res, next) => {
  if (err instanceof AppError)
    return res.status(err.status).json({ message: err.message });

  if (err.code === '23505')
    return res.status(409).json({ message: 'El registro ya existe.' });

  if (err.code === '23503')
    return res.status(409).json({ message: 'Referencia a registro inexistente.' });

  if (ERRORES_DE_DATOS[err.code])
    return res.status(400).json({ message: ERRORES_DE_DATOS[err.code] });

  // JSON mal formado en el cuerpo de la peticion.
  if (err.type === 'entity.parse.failed')
    return res.status(400).json({ message: 'El cuerpo de la petición no es un JSON válido.' });

  console.error(err);
  res.status(500).json({ message: 'Error interno del servidor.' });
};
