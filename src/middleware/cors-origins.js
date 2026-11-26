'use strict';
// Que paginas web pueden llamar a la API con la sesion del usuario.
//
// Se leen de las variables de entorno:
//   FRONTEND_URL  la direccion publica de la aplicacion (ya se usa en los correos)
//   CORS_ORIGINS  otras direcciones permitidas, separadas por coma (opcional)
// Fuera de produccion tambien se permite localhost (desarrollo y pruebas).
// Las llamadas sin cabecera Origin (servidor a servidor, curl) no son de un
// navegador y no se ven afectadas.

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const sinBarraFinal = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

function origenesConfigurados() {
  return [process.env.FRONTEND_URL, process.env.CLIENT_ORIGIN, ...String(process.env.CORS_ORIGINS || '').split(',')]
    .map(sinBarraFinal)
    .filter(Boolean);
}

/**
 * @param {string|undefined} origin  Cabecera Origin de la peticion.
 * @param {string} [host]            Cabecera Host: un origen igual al propio servidor siempre vale.
 */
function origenPermitido(origin, host) {
  if (!origin) return true;
  const normalizado = sinBarraFinal(origin);
  if (origenesConfigurados().includes(normalizado)) return true;
  if (host && (normalizado === `http://${host}`.toLowerCase() || normalizado === `https://${host}`.toLowerCase())) return true;
  if (process.env.NODE_ENV !== 'production' && LOCAL.test(origin)) return true;
  return false;
}

module.exports = { origenPermitido };
