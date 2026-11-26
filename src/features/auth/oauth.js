'use strict';
// Entrar con Google o Microsoft. Ver src/services/oauth.js para el protocolo.
//
// Reglas (pensadas para no abrir una puerta trasera a cuentas ajenas):
//  - Si esa cuenta de Google/Microsoft ya esta vinculada a un usuario, entra.
//  - Si no, se busca un usuario con el MISMO correo, pero solo si el proveedor
//    certifica que ese correo es de la persona. Si existe, se vincula y entra.
//  - Si no hay ningun usuario con ese correo, se crea uno nuevo SIN ACTIVAR y
//    con rol cliente (igual que el registro normal): un administrador debe
//    activarlo. Asi nadie se vuelve "equipo" solo por tener Gmail.
//  - Cuenta desactivada o bloqueada: no entra, igual que con contraseña.
//  - Una persona ya dentro de KOOP puede vincular su cuenta a mano
//    (POST /oauth/:proveedor/vincular), util cuando su correo de Microsoft no
//    viene verificado o es distinto al de KOOP.
// Al terminar, el backend deja la cookie de sesion de siempre (refreshToken) y
// devuelve al navegador al front, que recupera la sesion con /auth/refresh.
// Ningun token viaja en la URL.

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt    = require('jsonwebtoken');
const { authenticate } = require('../../middleware/auth');
const { rateLimit } = require('../../middleware/rate-limit');
const { users, identidades, catalogos } = require('../../repositories');
const oauth = require('../../services/oauth');
const { signRefreshToken, refreshCookieOptions } = require('./_helpers');

const COOKIE_ESTADO = 'koop_oauth';
const ESTADO_MIN = 10;

const secretoEstado = () => process.env.OAUTH_STATE_SECRET || process.env.REFRESH_TOKEN_SECRET;
const frontend = () => (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');

function cookieEstadoOpciones() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // 'lax' (no 'strict'): la vuelta desde Google/Microsoft es una navegacion
    // de otro sitio y la cookie tiene que viajar en ella.
    sameSite: 'lax',
    maxAge: ESTADO_MIN * 60 * 1000,
    path: '/',
  };
}

function limpiarEstado(res) {
  const { httpOnly, secure, sameSite, path } = cookieEstadoOpciones();
  res.clearCookie(COOKIE_ESTADO, { httpOnly, secure, sameSite, path });
}

// Solo rutas internas del front: evita usar KOOP para redirigir a otro sitio.
function rutaSegura(r) {
  return typeof r === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(r) && !r.includes('\\') ? r : '/';
}

function volverAlFront(res, { error, ok, volver = '/login' }) {
  const url = new URL(frontend() + rutaSegura(volver));
  if (error) url.searchParams.set('oauth_error', error);
  if (ok) url.searchParams.set('oauth', ok);
  return res.redirect(302, url.toString());
}

function iguales(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

const limiteOAuth = rateLimit({ nombre: 'oauth', ventanaMs: 15 * 60 * 1000, max: 60 });

// ─── GET /oauth/proveedores ────────────────────────────────────────────────
// Para que el front muestre solo los botones que estan configurados.
const proveedores = {
  method: 'GET', path: '/oauth/proveedores', middleware: [],
  handler(_req, res) {
    return res.json({
      proveedores: oauth.proveedoresActivos().map((id) => ({ id, nombre: oauth.PROVEEDORES[id].nombre })),
    });
  },
};

// ─── GET /oauth/identidades ── cuentas vinculadas de quien pregunta ─────────
const misIdentidades = {
  method: 'GET', path: '/oauth/identidades', middleware: [authenticate],
  async handler(req, res, next) {
    try {
      return res.json({ identidades: await identidades.findByUsuario(req.user.sub) });
    } catch (err) { next(err); }
  },
};

// ─── DELETE /oauth/identidades/:proveedor ──────────────────────────────────
const desvincular = {
  method: 'DELETE', path: '/oauth/identidades/:proveedor', middleware: [authenticate],
  async handler(req, res, next) {
    try {
      const ok = await identidades.desvincular(req.user.sub, String(req.params.proveedor).toLowerCase());
      if (!ok) return res.status(404).json({ message: 'No tienes esa cuenta vinculada.' });
      return res.json({ message: 'Cuenta desvinculada.' });
    } catch (err) { next(err); }
  },
};

// ─── POST /oauth/:proveedor/vincular ───────────────────────────────────────
// Quien ya inicio sesion pide un enlace (valido 2 minutos) para vincular su
// cuenta. Se hace asi porque ir a Google es una navegacion completa del
// navegador y no puede llevar la cabecera Authorization.
const pedirVinculo = {
  method: 'POST', path: '/oauth/:proveedor/vincular', middleware: [authenticate],
  handler(req, res) {
    const nombre = String(req.params.proveedor).toLowerCase();
    if (!oauth.proveedor(nombre)) return res.status(404).json({ message: 'Proveedor no disponible.' });
    const vinculo = jwt.sign(
      { sub: String(req.user.sub), type: 'oauth-vinculo', volver: rutaSegura(req.body?.volver) },
      secretoEstado(),
      { expiresIn: '2m' },
    );
    return res.json({ url: `/auth/oauth/${nombre}?vinculo=${encodeURIComponent(vinculo)}` });
  },
};

// ─── GET /oauth/:proveedor ── va a la pagina de Google/Microsoft ───────────
const iniciar = {
  method: 'GET', path: '/oauth/:proveedor', middleware: [limiteOAuth],
  handler(req, res) {
    const nombre = String(req.params.proveedor).toLowerCase();
    if (!oauth.proveedor(nombre)) return volverAlFront(res, { error: 'proveedor_no_disponible' });

    let uid = null;
    let volver = '/login';
    if (req.query.vinculo) {
      try {
        const v = jwt.verify(String(req.query.vinculo), secretoEstado());
        if (v.type !== 'oauth-vinculo') throw new Error('tipo');
        uid = v.sub;
        volver = v.volver || '/';
      } catch {
        return volverAlFront(res, { error: 'vinculo_vencido', volver: '/' });
      }
    }

    const { url, state, nonce, verifier } = oauth.iniciar(nombre);
    const estado = jwt.sign(
      { type: 'oauth-estado', proveedor: nombre, state, nonce, verifier, uid, volver },
      secretoEstado(),
      { expiresIn: `${ESTADO_MIN}m` },
    );
    res.cookie(COOKIE_ESTADO, estado, cookieEstadoOpciones());
    return res.redirect(302, url);
  },
};

async function asignarRolCliente(idUsuario) {
  try {
    const roles = await catalogos.roles.findAll({ active: true });
    const rol = roles.find((r) => r.nombre === 'cliente');
    if (rol) await users.addRole(idUsuario, rol.id, null);
  } catch (e) {
    console.error('[OAUTH] error asignando rol cliente:', e.message);
  }
}

// Busca (o crea pendiente) al usuario que corresponde a este perfil externo.
// Devuelve { user } o { resultado: 'pendiente' } o lanza OAuthError.
async function resolverUsuario(perfil) {
  const ident = await identidades.findByProveedor(perfil.proveedor, perfil.sujeto);
  if (ident) {
    await identidades.marcarUso(ident.id, perfil.emailVerificado ? perfil.email : null);
    const user = await users.findById(ident.id_usuario);
    if (!user) throw new oauth.OAuthError('usuario_no_encontrado');
    return { user };
  }

  if (!perfil.email || !perfil.emailVerificado) throw new oauth.OAuthError('correo_no_verificado');

  const existente = await users.findByEmail(perfil.email);
  if (existente) {
    const fila = await identidades.vincular(existente.id, perfil);
    // Ya tenia otra cuenta de este mismo proveedor vinculada: no se cambia
    // sola; la persona debe desvincular la anterior desde su perfil.
    if (!fila) throw new oauth.OAuthError('ya_tiene_otra_cuenta');
    return { user: existente };
  }

  const password_hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), parseInt(process.env.BCRYPT_SALT_ROUNDS || '10', 10));
  const nuevo = await users.create({
    nombre: perfil.nombre || perfil.email.split('@')[0],
    email: perfil.email,
    password_hash,
    active: false,
  }, null);
  await identidades.vincular(nuevo.id, perfil);
  await asignarRolCliente(nuevo.id);
  return { resultado: 'pendiente' };
}

// ─── GET /oauth/:proveedor/callback ── vuelta desde el proveedor ───────────
const callback = {
  method: 'GET', path: '/oauth/:proveedor/callback', middleware: [limiteOAuth],
  async handler(req, res) {
    const nombre = String(req.params.proveedor).toLowerCase();
    let estado = null;
    try {
      estado = jwt.verify(String(req.cookies?.[COOKIE_ESTADO] || ''), secretoEstado());
    } catch { /* sin cookie o vencida */ }
    limpiarEstado(res);
    const volver = estado?.uid ? estado.volver || '/' : '/login';

    try {
      if (!estado || estado.type !== 'oauth-estado' || estado.proveedor !== nombre) throw new oauth.OAuthError('sesion_vencida');
      if (req.query.error) throw new oauth.OAuthError(req.query.error === 'access_denied' ? 'cancelado' : 'proveedor_error', String(req.query.error));
      if (!iguales(req.query.state, estado.state)) throw new oauth.OAuthError('sesion_vencida', 'state');
      if (!req.query.code) throw new oauth.OAuthError('proveedor_error', 'sin code');

      const perfil = await oauth.completar(nombre, { code: String(req.query.code), verifier: estado.verifier, nonce: estado.nonce });

      // Modo vincular: la persona ya estaba dentro de KOOP.
      if (estado.uid) {
        const ident = await identidades.findByProveedor(perfil.proveedor, perfil.sujeto);
        if (ident && String(ident.id_usuario) !== String(estado.uid)) throw new oauth.OAuthError('cuenta_de_otra_persona');
        if (!ident && !(await identidades.vincular(estado.uid, perfil))) throw new oauth.OAuthError('ya_tiene_otra_cuenta');
        return volverAlFront(res, { ok: 'vinculada', volver });
      }

      const r = await resolverUsuario(perfil);
      if (r.resultado === 'pendiente') return volverAlFront(res, { ok: 'pendiente' });

      const { user } = r;
      if (user.locked_until && new Date(user.locked_until) > new Date()) throw new oauth.OAuthError('cuenta_bloqueada');
      if (!user.active) throw new oauth.OAuthError('cuenta_inactiva');

      await users.resetFailedAttempts(user.id);
      await users.updateLastLogin(user.id);
      res.cookie('refreshToken', signRefreshToken(user), refreshCookieOptions());
      // El tablero recupera la sesion con la cookie (ProtectedRoute espera a /auth/refresh).
      return volverAlFront(res, { ok: 'ok', volver: '/dashboard' });
    } catch (e) {
      const codigo = e instanceof oauth.OAuthError ? e.codigo : 'error_interno';
      console.error(`[OAUTH] ${nombre}: ${codigo}${e.message && e.message !== codigo ? ` (${e.message})` : ''}`);
      return volverAlFront(res, { error: codigo, volver });
    }
  },
};

// El orden importa: las rutas fijas antes que /oauth/:proveedor.
module.exports = [proveedores, misIdentidades, desvincular, pedirVinculo, callback, iniciar];
