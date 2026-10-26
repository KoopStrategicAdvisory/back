-- "Recordatorio": un aviso en el calendario de algo que hay que recordar ese día (por ejemplo, que vence el
-- plazo del demandado para contestar). No es una tarea ni genera trabajo: es solo un aviso. Es un tipo más
-- de evento del calendario, junto a reunión y anuncio.
-- La columna `tipo` medía 10 letras y "recordatorio" tiene 12: se ensancha. Idempotente.
ALTER TABLE evento_calendario DROP CONSTRAINT IF EXISTS evento_calendario_tipo_check;
ALTER TABLE evento_calendario ALTER COLUMN tipo TYPE varchar(20);
ALTER TABLE evento_calendario ADD CONSTRAINT evento_calendario_tipo_check CHECK (tipo IN ('reunion','anuncio','recordatorio'));
