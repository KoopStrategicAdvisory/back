-- El rol "emprendedor" (plan individual, sin estructura de firma) no se usa en
-- KOOP: se desactiva para que no aparezca al asignar roles. Se hace UNA sola vez
-- (marca en migracion_aplicada): si algun dia alguien lo reactiva a mano, el
-- arranque del servidor no lo vuelve a apagar.
CREATE TABLE IF NOT EXISTS migracion_aplicada (
  nombre      varchar(120) PRIMARY KEY,
  aplicada_en timestamptz  NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migracion_aplicada WHERE nombre = 'desactivar-rol-emprendedor') THEN
    UPDATE roles SET active = FALSE WHERE nombre = 'emprendedor';
    INSERT INTO migracion_aplicada (nombre) VALUES ('desactivar-rol-emprendedor');
  END IF;
END $$;
