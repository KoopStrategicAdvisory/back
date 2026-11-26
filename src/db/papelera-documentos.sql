-- Papelera de documentos y expedientes.
-- Eliminar desde la app solo marca el registro inactivo y anota CUANDO se
-- elimino (fecha_eliminacion). Mientras no pasen PAPELERA_DIAS (30 por
-- defecto) se puede restaurar. Pasado el plazo, la purga diaria
-- (services/papelera.js) borra el archivo de S3 y anota fecha_purga: el
-- registro se conserva como constancia de que el documento existio.
--
-- Los documentos eliminados ANTES de esta migracion quedan con
-- fecha_eliminacion NULL a proposito: la purga automatica no los toca. Se
-- revisan con scripts/auditar-huerfanos-s3.cjs y se limpian solo con
-- aprobacion explicita.
ALTER TABLE documentos
  ADD COLUMN IF NOT EXISTS fecha_eliminacion timestamptz,
  ADD COLUMN IF NOT EXISTS fecha_purga       timestamptz;

ALTER TABLE expediente
  ADD COLUMN IF NOT EXISTS fecha_eliminacion timestamptz;
