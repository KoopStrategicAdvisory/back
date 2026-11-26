-- Los eventos de calendario (reunión/anuncio) solo tenían un punto en el
-- tiempo (fecha + hora), sin duración: no alcanza para dibujar un bloque con
-- alto real en una vista de día/semana por horas. Columna opcional (no todos
-- los eventos existentes tienen hora, y sin hora tampoco tiene sentido una
-- duración) — el valor por defecto visual cuando falta vive en el frontend,
-- nunca se inventa aquí.
ALTER TABLE evento_calendario
  ADD COLUMN IF NOT EXISTS duracion_minutos smallint;
