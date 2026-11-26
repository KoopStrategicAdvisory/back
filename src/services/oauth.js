'use strict';
// Inicio de sesion con cuentas externas (OAuth 2.0 / OpenID Connect).
//
// Flujo "Authorization Code + PKCE", todo del lado del servidor:
//   1. El navegador va a /api/auth/oauth/<proveedor>; el backend lo manda a la
//      pagina de Google/Microsoft con un `state`, un `nonce` y un reto PKCE.
//   2. El proveedor devuelve al navegador a .../callback?code=...&state=...
//   3. El backend cambia ese `code` por un id_token hablando DIRECTO con el
//      proveedor (con su clave secreta) y lee de ahi quien es la persona.
// Como el id_token llega por esa conexion directa (TLS, autenticada con la
// clave secreta), OpenID Connect permite no revisar su firma (OIDC Core
// 3.1.3.7, punto 6); si se revisan emisor, audiencia, vencimiento y nonce.
//
// Un proveedor solo queda disponible si tiene su CLIENT_ID y CLIENT_SECRET en
// las variables de entorno. Para agregar otro (p. ej. Facebook) basta con
// sumar una entrada a PROVEEDORES con su `perfil()`.

const crypto = require('crypto');
const axios  = require('axios');
const jwt    = require('jsonwebtoken');

// Cuentas personales de Microsoft (outlook.com, hotmail.com, live.com): todas
// viven en este "tenant" fijo, y en ellas Microsoft si verifica el correo.
const TENANT_CUENTAS_PERSONALES = '9188040d-6c67-4c5b-b112-36a304b66dad';

class OAuthError extends Error {
  constructor(codigo, detalle) {
    super(detalle || codigo);
    this.codigo = codigo;
  }
}

function tenantMicrosoft() {
  return (process.env.MICROSOFT_TENANT || 'common').trim();
}

const PROVEEDORES = {
  google: {
    nombre: 'Google',
    clientId: () => process.env.GOOGLE_CLIENT_ID,
    clientSecret: () => process.env.GOOGLE_CLIENT_SECRET,
    authorizeUrl: () => 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: () => 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    extraAuthorize: { prompt: 'select_account' },
    emisorValido: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
    perfil: (c) => ({
      sujeto: c.sub,
      email: c.email ? String(c.email).toLowerCase() : null,
      emailVerificado: c.email_verified === true || c.email_verified === 'true',
      nombre: c.name || [c.given_name, c.family_name].filter(Boolean).join(' ') || null,
      foto: c.picture || null,
    }),
  },
  microsoft: {
    nombre: 'Microsoft',
    clientId: () => process.env.MICROSOFT_CLIENT_ID,
    clientSecret: () => process.env.MICROSOFT_CLIENT_SECRET,
    authorizeUrl: () => `https://login.microsoftonline.com/${tenantMicrosoft()}/oauth2/v2.0/authorize`,
    tokenUrl: () => `https://login.microsoftonline.com/${tenantMicrosoft()}/oauth2/v2.0/token`,
    scope: 'openid email profile',
    extraAuthorize: { prompt: 'select_account' },
    emisorValido: (iss, c) => {
      if (!c.tid || iss !== `https://login.microsoftonline.com/${c.tid}/v2.0`) return false;
      const t = tenantMicrosoft().toLowerCase();
      if (t === 'common') return true;
      if (t === 'consumers') return c.tid === TENANT_CUENTAS_PERSONALES;
      if (t === 'organizations') return c.tid !== TENANT_CUENTAS_PERSONALES;
      return c.tid.toLowerCase() === t; // un tenant concreto (solo la empresa)
    },
    perfil: (c) => ({
      sujeto: c.sub,
      // `email` puede no venir; `preferred_username` NO sirve para identificar
      // a nadie (en cuentas de trabajo lo pone el administrador de la empresa
      // y puede ser cualquier cosa), solo se usa para mostrar.
      email: c.email ? String(c.email).toLowerCase() : null,
      // Solo se confia en el correo para buscar una cuenta existente si
      // Microsoft lo verifico: cuentas personales, o empresas cuyo dominio
      // esta verificado (claim opcional `xms_edov`, hay que activarlo en el
      // registro de la aplicacion en Azure).
      emailVerificado: !!c.email && (c.tid === TENANT_CUENTAS_PERSONALES || c.xms_edov === true || c.xms_edov === 1 || c.xms_edov === '1'),
      nombre: c.name || null,
      foto: null,
    }),
  },
};

function proveedor(nombre) {
  const p = PROVEEDORES[String(nombre || '').toLowerCase()];
  if (!p || !p.clientId() || !p.clientSecret()) return null;
  return p;
}

function proveedoresActivos() {
  return Object.keys(PROVEEDORES).filter((n) => proveedor(n));
}

// Direccion a la que el proveedor devuelve al navegador. Debe registrarse
// EXACTAMENTE igual en la consola de Google / Azure.
//   Desarrollo: http://localhost:5173/api (pasa por el proxy de Vite, asi la
//               cookie de sesion queda en el mismo sitio que usa el front).
//   Produccion: https://<backend>/api
function callbackUrl(nombre) {
  const base = (process.env.OAUTH_CALLBACK_BASE || `${process.env.FRONTEND_URL || 'http://localhost:5173'}/api`).replace(/\/+$/, '');
  return `${base}/auth/oauth/${nombre}/callback`;
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const aleatorio = () => b64url(crypto.randomBytes(32));

// Arma la URL del proveedor y los secretos que hay que recordar hasta la vuelta.
function iniciar(nombre) {
  const p = proveedor(nombre);
  if (!p) throw new OAuthError('proveedor_no_disponible');
  const state = aleatorio();
  const nonce = aleatorio();
  const verifier = aleatorio();
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const params = new URLSearchParams({
    client_id: p.clientId(),
    response_type: 'code',
    redirect_uri: callbackUrl(nombre),
    scope: p.scope,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...p.extraAuthorize,
  });
  return { url: `${p.authorizeUrl()}?${params.toString()}`, state, nonce, verifier };
}

// Cambia el `code` por el id_token y devuelve el perfil ya validado.
async function completar(nombre, { code, verifier, nonce }) {
  const p = proveedor(nombre);
  if (!p) throw new OAuthError('proveedor_no_disponible');
  let data;
  try {
    const resp = await axios.post(p.tokenUrl(), new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(nombre),
      client_id: p.clientId(),
      client_secret: p.clientSecret(),
      code_verifier: verifier,
    }).toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      timeout: 10000,
    });
    data = resp.data;
  } catch (e) {
    const detalle = e.response?.data?.error_description || e.response?.data?.error || e.message;
    throw new OAuthError('intercambio_fallido', detalle);
  }

  const claims = data?.id_token ? jwt.decode(data.id_token) : null;
  if (!claims || typeof claims !== 'object') throw new OAuthError('token_invalido', 'sin id_token');

  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(p.clientId())) throw new OAuthError('token_invalido', 'audiencia');
  if (!p.emisorValido(claims.iss, claims)) throw new OAuthError('token_invalido', 'emisor');
  const ahora = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < ahora - 60) throw new OAuthError('token_invalido', 'vencido');
  if (!claims.nonce || claims.nonce !== nonce) throw new OAuthError('token_invalido', 'nonce');
  if (!claims.sub) throw new OAuthError('token_invalido', 'sin sujeto');

  return { proveedor: nombre, ...p.perfil(claims) };
}

module.exports = { proveedor, proveedoresActivos, callbackUrl, iniciar, completar, OAuthError, PROVEEDORES };
