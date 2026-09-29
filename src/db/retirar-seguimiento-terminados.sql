-- Los expedientes que YA estaban en un estado terminal (terminado por
-- sentencia, archivado, ganado, perdido) cuando se agregó esta regla se
-- retiran una sola vez de la consulta diaria — de ahí en adelante, cambiar el
-- estado de un expediente ya los retira solo (ver repositories/expedientes.js,
-- función update). Se hace UNA sola vez (marca en migracion_aplicada): si
-- alguien vuelve a agregar a mano un proceso ya cerrado despues, esto no se lo
-- vuelve a quitar.
CREATE TABLE IF NOT EXISTS migracion_aplicada (
  nombre      varchar(120) PRIMARY KEY,
  aplicada_en timestamptz  NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migracion_aplicada WHERE nombre = 'retirar-seguimiento-expedientes-terminados') THEN
    UPDATE seguimiento_diario sd
    SET hasta = (now() AT TIME ZONE 'America/Bogota')::date
    FROM expediente_radicado_publico rp
    JOIN expediente e ON e.id = rp.id_expediente
    JOIN estado_proceso ep ON ep.id = e.id_estado_proceso
    WHERE sd.id_radicado_publico = rp.id
      AND sd.hasta IS NULL
      AND ep.nombre IN ('Terminado por sentencia', 'Archivado', 'Ganado', 'Perdido');
    INSERT INTO migracion_aplicada (nombre) VALUES ('retirar-seguimiento-expedientes-terminados');
  END IF;
END $$;
