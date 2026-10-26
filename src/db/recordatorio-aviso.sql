-- Aviso por correo de los RECORDATORIOS del calendario (ver services/notificacionesCorreo.js, enviarRecordatorios).
--  * aviso_minutos_antes: cuánto antes de la hora del recordatorio se avisa. NULL = no avisar por correo;
--    0 = a la hora; 15, 60, 1440 (un día)… Los recordatorios que ya existían quedan en NULL (no se les manda nada).
--  * aviso_enviado_at: cuándo salió el aviso (para que salga una sola vez). Si se cambia la fecha, la hora o el
--    "avisar antes", se borra y el aviso vuelve a quedar pendiente. Idempotente.
ALTER TABLE evento_calendario ADD COLUMN IF NOT EXISTS aviso_minutos_antes integer;
ALTER TABLE evento_calendario ADD COLUMN IF NOT EXISTS aviso_enviado_at timestamptz;
CREATE INDEX IF NOT EXISTS ix_evento_aviso_pendiente ON evento_calendario (fecha) WHERE tipo = 'recordatorio' AND aviso_enviado_at IS NULL AND aviso_minutos_antes IS NOT NULL;
