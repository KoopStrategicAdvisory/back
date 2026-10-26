-- Cuando la Rama Judicial no responde (o no encuentra el radicado) la revisión automática no se puede hacer.
-- Se guarda aquí QUÉ pasó y CUÁNDO, por radicado, para avisarlo en la pantalla de Consultas en vez de dejarlo
-- solo en la terminal del servidor. Se borra solo cuando una revisión posterior sale bien. Idempotente.
ALTER TABLE expediente_radicado_publico
  ADD COLUMN IF NOT EXISTS ultimo_error_consulta text,
  ADD COLUMN IF NOT EXISTS fecha_ultimo_error timestamptz;
