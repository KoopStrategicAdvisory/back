-- Las actuaciones tenian dos usos mezclados: el registro interno del abogado
-- (estrategia, notas) y el avance que se le cuenta al cliente. Sin una marca,
-- el portal le devolvia TODO al cliente. Ahora el cliente solo ve las que el
-- equipo marca como visibles; por defecto quedan ocultas (lo seguro).
ALTER TABLE actuaciones
  ADD COLUMN IF NOT EXISTS visible_cliente boolean NOT NULL DEFAULT false;
