-- Numero de paginas (folios) de cada PDF subido. Se cuenta al subirlo
-- (services/pdfPaginas.js); los PDFs que ya existian antes quedan en NULL
-- hasta que un administrador los cuenta desde /admin/expedientes
-- (POST /documentos/contar-paginas). Los folios de un expediente son la suma
-- de las paginas de sus PDFs.
ALTER TABLE documentos
  ADD COLUMN IF NOT EXISTS num_paginas integer;
