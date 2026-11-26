-- "Confirmar terminación" (ver repositories/tareas.js, confirmarRealizada):
-- deja la tarea marcada como confirmada-realizada, aparte de su estado real
-- (que sigue siendo "Completada"). Con esto el front puede sacarla de la
-- vista normal de Tareas y guardarla en un histórico, sin depender de en qué
-- tablero/columna de Kanban esté.
ALTER TABLE tareas
  ADD COLUMN IF NOT EXISTS fecha_confirmacion_realizada timestamptz,
  ADD COLUMN IF NOT EXISTS id_usuario_confirmo bigint REFERENCES users(id) ON DELETE SET NULL;
