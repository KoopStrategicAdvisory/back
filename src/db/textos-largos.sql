-- Textos que las personas escriben largos (un título que es casi un párrafo, el nombre completo de una autoridad):
-- el límite de 255 letras hacía fallar el guardado con "Algún texto es demasiado largo". Pasan a texto libre.
-- Idempotente: si ya son texto, no cambia nada.
ALTER TABLE actuaciones       ALTER COLUMN titulo TYPE text;
ALTER TABLE actuaciones       ALTER COLUMN autoridad_emite TYPE text;
ALTER TABLE tareas            ALTER COLUMN titulo TYPE text;
ALTER TABLE evento_calendario ALTER COLUMN titulo TYPE text;
ALTER TABLE audiencias        ALTER COLUMN juzgado_o_autoridad TYPE text;
