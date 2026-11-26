-- Actuaciones como bitácora del expediente: además de lo que dicen los despachos (autos, memoriales...),
-- sirven para dejar constancia de lo que pasó (una visita, una llamada, "a la espera de...") y de
-- anotaciones importantes (una nulidad) que deben verse resaltadas.
--  * tipo_actuacion.clase: 'procesal' (lo formal) o 'gestion' (notas y gestiones del equipo).
--  * actuaciones.destacada: se resalta en el expediente.
--  * actuaciones.id_tarea: si se registró desde una tarea (qué se hizo en ella).
-- Todo es idempotente: se puede correr cuantas veces haga falta.
ALTER TABLE tipo_actuacion ADD COLUMN IF NOT EXISTS clase varchar(10) NOT NULL DEFAULT 'procesal';
ALTER TABLE actuaciones   ADD COLUMN IF NOT EXISTS destacada boolean NOT NULL DEFAULT false;
ALTER TABLE actuaciones   ADD COLUMN IF NOT EXISTS id_tarea bigint REFERENCES tareas(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_actuaciones_tarea ON actuaciones (id_tarea);

INSERT INTO tipo_actuacion (nombre, descripcion, clase, active)
SELECT v.nombre, v.descripcion, v.clase, TRUE
FROM (VALUES
  ('Nulidad',              'Solicitud, anotación o declaración de nulidad',                 'procesal'),
  ('Interposición de recurso', 'Recurso interpuesto por nosotros contra una decisión',        'procesal'),
  ('Visita al despacho',   'Se asistió al despacho o a la entidad',                         'gestion'),
  ('Llamada',              'Comunicación telefónica con el despacho, la contraparte o un tercero', 'gestion'),
  ('Reunión',              'Reunión con el cliente, la contraparte o un tercero',           'gestion'),
  ('Nota de estado',       'Dónde está el proceso y a qué se está a la espera',             'gestion'),
  ('Seguimiento',          'Revisión o seguimiento del proceso',                            'gestion')
) AS v(nombre, descripcion, clase)
WHERE NOT EXISTS (SELECT 1 FROM tipo_actuacion t WHERE lower(t.nombre) = lower(v.nombre));
