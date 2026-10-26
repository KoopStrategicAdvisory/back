-- Una tarea solo tenía el día en que vence (fecha_limite, tipo date). Para poder
-- ponerla a una hora concreta en la agenda del día y de la semana (arrastrándola
-- a la hora que se quiera) se guardan dos datos opcionales: la hora y cuánto
-- se calcula que dura. Sin hora, la tarea sigue siendo "de todo el día".
ALTER TABLE tareas
  ADD COLUMN IF NOT EXISTS hora_limite time,
  ADD COLUMN IF NOT EXISTS duracion_minutos smallint;
