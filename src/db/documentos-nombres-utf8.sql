-- Reparar nombres de archivo que se guardaron mal por leer los bytes UTF-8 como
-- latin1 ("ejecuciÃ³n" en vez de "ejecución"; ver utils/nombreArchivo.js). Solo
-- toca los que tienen la marca tipica (Ã/Â) Y que, reinterpretados, son UTF-8
-- valido y distinto; el resto no se toca. Se puede correr las veces que sea:
-- una vez reparados ya no tienen la marca.
CREATE OR REPLACE FUNCTION pg_temp.reparar_utf8(t text) RETURNS text AS $$
BEGIN
  RETURN convert_from(convert_to(t, 'LATIN1'), 'UTF8');
EXCEPTION WHEN others THEN
  RETURN t;
END;
$$ LANGUAGE plpgsql;

UPDATE documentos
   SET nombre_archivo = pg_temp.reparar_utf8(nombre_archivo)
 WHERE nombre_archivo ~ '[ÃÂ]' AND pg_temp.reparar_utf8(nombre_archivo) <> nombre_archivo;

UPDATE documentos
   SET titulo = pg_temp.reparar_utf8(titulo)
 WHERE titulo ~ '[ÃÂ]' AND pg_temp.reparar_utf8(titulo) <> titulo;
