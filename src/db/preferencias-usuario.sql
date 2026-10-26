-- Preferencias de apariencia de cada persona (estilo del calendario, estilo del
-- reloj...). Van en el perfil, no en el navegador, para que la persona vea lo
-- mismo desde cualquier computador. Es un JSON chico; los valores permitidos
-- los valida la ruta PUT /auth/me (ver features/auth/update-me.js).
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS preferencias jsonb NOT NULL DEFAULT '{}'::jsonb;
