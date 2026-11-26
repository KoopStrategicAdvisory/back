-- Modelo de consumo (plan) contratado por la instalación de KOOP.
-- El catálogo de planes (Individual, Estándar, Profesional, Enterprise) vive en código
-- (src/services/planes.js); aquí solo se guarda cuál está activo y con cuánto almacenamiento.
-- Una sola fila (id = 1). Idempotente.
CREATE TABLE IF NOT EXISTS suscripcion_plan (
  id                    smallint     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  codigo_plan           varchar(20)  NOT NULL
                        CHECK (codigo_plan IN ('individual','estandar','profesional','enterprise')),
  almacenamiento_gb     integer      NOT NULL CHECK (almacenamiento_gb > 0),
  id_usuario_actualiza  bigint       REFERENCES users(id) ON DELETE SET NULL,
  updated_at            timestamptz  NOT NULL DEFAULT now()
);

-- La firma ya opera con varias personas: arranca en Enterprise 100 GB para no bloquear a nadie.
INSERT INTO suscripcion_plan (id, codigo_plan, almacenamiento_gb)
VALUES (1, 'enterprise', 100)
ON CONFLICT (id) DO NOTHING;
