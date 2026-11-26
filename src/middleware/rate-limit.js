'use strict';
// Limitador de intentos en memoria (sin dependencias). Sirve para frenar
// adivinar contraseñas y llenar de correos a alguien.
//
// Limites: al vivir en la memoria del proceso, se reinician al reiniciar el
// servidor y no se comparten entre varias copias del servidor. Para la escala
// de la firma alcanza; si algun dia hay varias instancias, hay que moverlo a
// la base de datos o a Redis.
//
// Se desactiva solo en pruebas (NODE_ENV=test) o con RATE_LIMIT_DISABLED=1
// (el servidor aislado de las pruebas de navegador).

const cubetas = new Map(); // clave -> { cuenta, expira }

function desactivado() {
  return process.env.NODE_ENV === 'test' || process.env.RATE_LIMIT_DISABLED === '1';
}

// Limpieza perezosa para que el mapa no crezca sin fin.
function limpiar(ahora) {
  if (cubetas.size < 5000) return;
  for (const [clave, c] of cubetas) if (c.expira <= ahora) cubetas.delete(clave);
}

/**
 * @param {object}   o
 * @param {string}   o.nombre       Prefijo para separar limitadores distintos.
 * @param {number}   o.ventanaMs    Duracion de la ventana.
 * @param {number}   o.max          Intentos permitidos dentro de la ventana.
 * @param {(req)=>string} [o.clave] Como identificar a quien intenta (por defecto, su IP).
 * @param {boolean}  [o.soloFallos] Contar solo las respuestas con error (>= 400):
 *                                  un login correcto no gasta intentos.
 * @param {string}   [o.mensaje]
 */
function rateLimit({ nombre, ventanaMs, max, clave, soloFallos = false, mensaje }) {
  return function limitador(req, res, next) {
    if (desactivado()) return next();
    const ahora = Date.now();
    const id = `${nombre}:${clave ? clave(req) : req.ip}`;
    let cubeta = cubetas.get(id);
    if (!cubeta || cubeta.expira <= ahora) {
      cubeta = { cuenta: 0, expira: ahora + ventanaMs };
      cubetas.set(id, cubeta);
      limpiar(ahora);
    }

    if (cubeta.cuenta >= max) {
      const segundos = Math.max(1, Math.ceil((cubeta.expira - ahora) / 1000));
      res.set('Retry-After', String(segundos));
      return res.status(429).json({
        message: mensaje || 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
      });
    }

    if (soloFallos) {
      res.on('finish', () => { if (res.statusCode >= 400) cubeta.cuenta += 1; });
    } else {
      cubeta.cuenta += 1;
    }
    next();
  };
}

const correoDe = (req) => String(req.body?.email || '').trim().toLowerCase();

// Reinicia todo (para las pruebas del propio limitador).
function reiniciarLimites() { cubetas.clear(); }

module.exports = { rateLimit, correoDe, reiniciarLimites };
