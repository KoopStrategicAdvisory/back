'use strict';

// multer entrega file.originalname decodificado como latin1: un archivo
// "ejecución.pdf" llega como "ejecuciÃ³n.pdf" (los bytes UTF-8 leidos uno a
// uno). Se revierte reinterpretando esos bytes como UTF-8. Si el texto ya
// trae algo fuera de latin1 (ya viene bien) o los bytes no forman UTF-8
// valido (es un nombre latin1 de verdad), se deja tal cual.
function nombreArchivoUtf8(nombre) {
  const s = String(nombre ?? '');
  if (/[^\u0000-ÿ]/.test(s)) return s;
  const decodificado = Buffer.from(s, 'latin1').toString('utf8');
  return decodificado.includes('�') ? s : decodificado;
}

module.exports = { nombreArchivoUtf8 };
