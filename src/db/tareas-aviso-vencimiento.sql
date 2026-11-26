-- Aviso por correo de "tu tarea está por vencer" (ver services/notificacionesCorreo.js, avisarTareasPorVencer).
-- Guarda para QUÉ fecha límite ya se avisó, así el aviso sale una sola vez por tarea y, si alguien cambia la
-- fecha límite, vuelve a salir para la nueva fecha. Idempotente.
ALTER TABLE tareas ADD COLUMN IF NOT EXISTS aviso_vencimiento_para date;
