'use strict';
// Levanta una instancia AISLADA del backend para las pruebas E2E de Playwright
// (ver v2/front/apps/koop/playwright.config.js). Nunca toca la base de datos
// real de la firma ni S3 ni el correo:
//  - Recrea desde cero una base propia (koop_e2e) en el mismo Postgres.
//  - Deja S3 y Resend sin configurar (los servicios ya toleran su ausencia).
//  - Siembra unos pocos usuarios de prueba con contraseña conocida.
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const DB = process.env.E2E_DB_NAME || 'koop_e2e';
// Protección: este script hace DROP DATABASE — solo puede apuntar a una base
// cuyo nombre empiece por koop_e2e, jamás a la real.
if (!/^koop_e2e[a-z0-9_]*$/.test(DB)) {
  throw new Error(`E2E_DB_NAME inválido (${DB}): debe empezar por koop_e2e`);
}

process.env.PGDATABASE = DB;
process.env.PORT = process.env.E2E_BACKEND_PORT || '4100';
process.env.NODE_ENV = 'development';
process.env.RATE_LIMIT_DISABLED = '1'; // las pruebas inician sesion cientos de veces desde la misma conexion
process.env.S3_BUCKET_NAME = '';
process.env.AWS_ACCESS_KEY_ID = '';
process.env.AWS_SECRET_ACCESS_KEY = '';
process.env.RESEND_API_KEY = 'e2e-clave-falsa'; // el fetch a Resend se intercepta abajo
// El "modo de pruebas" del .env (EMAIL_REDIRIGIR_A) manda TODOS los correos a una sola dirección:
// aquí rompería las pruebas, que buscan cada correo por su destinatario real. Y la telemetría de
// las pruebas no debe llegar al Grafana de desarrollo.
process.env.EMAIL_REDIRIGIR_A = '';
process.env.CORREO_EVENTOS = '';
delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
process.env.FRONTEND_URL = process.env.E2E_FRONT_URL || 'http://localhost:5199';

// S3 falso en memoria: las pruebas de documentos suben, descargan y borran
// archivos de verdad contra este stub, sin tocar el bucket real. Se aplica
// ANTES de cargar la app, porque los módulos toman las funciones al importarse.
// Las URLs de descarga apuntan a un mini servidor local (puerto 4101).
function instalarS3Falso() {
  const http = require('http');
  const s3 = require('../src/services/s3');
  const store = new Map();
  const correos = [];
  // Correos de mentira: cualquier POST a Resend se guarda aquí y NO sale a
  // internet. Las pruebas leen los enlaces desde /__emails?to=...
  const fetchReal = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.resend.com')) {
      const b = JSON.parse(opts.body);
      correos.push({ to: [].concat(b.to)[0], subject: b.subject, html: b.html, adjuntos: (b.attachments || []).map((x) => x.filename), tamanosAdjuntos: (b.attachments || []).map((x) => Buffer.from(x.content || '', 'base64').length) });
      return { ok: true, status: 200, json: async () => ({ id: 'e2e-fake' }), text: async () => '' };
    }
    return fetchReal(url, opts);
  };
  const PORT_BLOBS = Number(process.env.E2E_S3_PORT || 4101);
  http.createServer((req, res) => {
    if (req.url.startsWith('/__emails')) {
      const to = new URL(req.url, 'http://x').searchParams.get('to');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(correos.filter((c) => !to || c.to === to)));
    }
    // Solo para pruebas: deja revisiones automáticas de días pasados (la API solo deja registrar la de hoy), para probar
    // cómo se pliegan en el historial las repeticiones de "Actuación nueva". La más antigua es la novedad real.
    if (req.url.startsWith('/__sembrar-revisiones')) {
      const q = new URL(req.url, 'http://x').searchParams;
      const idRadicado = Number(q.get('radicado'));
      const dias = Math.max(1, Math.min(Number(q.get('dias')) || 3, 30));
      const resultado = q.get('resultado') === 'sin_movimiento' ? 'sin_movimiento' : 'actuacion_nueva';
      const observacion = q.get('observacion') || 'Generado automáticamente (Rama Judicial) — Fecha de actuación: 2026-10-22 — Actuación: Fijacion estado — Anotación: E2E repetida';
      (async () => {
        const { getDb } = require('../src/db/client');
        const db = await getDb();
        const { rows: [rp] } = await db.query('SELECT id, id_expediente, numero_radicado, organismo FROM expediente_radicado_publico WHERE id = $1', [idRadicado]);
        const { rows: [sistema] } = await db.query(`SELECT id FROM users WHERE email = 'sistema.rama-judicial@koop.internal'`);
        for (let i = dias; i >= 1; i--) {
          await db.query(`INSERT INTO consulta_externa_diaria
            (id_expediente, id_radicado_publico, numero_radicado, portal_consultado, fecha_consulta, resultado, observacion, id_usuario, repeticion, created_at)
            VALUES ($1,$2,$3,$4, CURRENT_DATE - $5::int, $6, $7, $8, $9, now() - ($5::int || ' days')::interval)`,
          [rp.id_expediente, rp.id, rp.numero_radicado, rp.organismo, i, resultado, observacion, sistema.id, resultado === 'actuacion_nueva' && i < dias]);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sembradas: dias }));
      })().catch((e) => { res.writeHead(500); res.end(String(e.message)); });
      return;
    }
    const key = decodeURIComponent(req.url.slice(1).split('?')[0]);
    const obj = store.get(key);
    if (!obj) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': obj.contentType || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' });
    res.end(obj.body);
  }).listen(PORT_BLOBS);
  Object.assign(s3, {
    async uploadBuffer({ key, body, contentType }) { store.set(key, { body, contentType }); return { key }; },
    async listObjects({ prefix }) { return [...store.keys()].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key })); },
    async getSignedDownloadUrl({ key }) { return `http://localhost:${PORT_BLOBS}/${encodeURIComponent(key)}`; },
    async deleteObject({ key }) { store.delete(key); return { key }; },
    async deletePrefix({ prefix }) {
      let deleted = 0;
      for (const k of [...store.keys()]) if (k.startsWith(prefix)) { store.delete(k); deleted++; }
      return { prefix, deleted };
    },
    async renamePrefix({ fromPrefix, toPrefix }) {
      const mapping = [];
      for (const k of [...store.keys()]) if (k.startsWith(fromPrefix)) {
        const to = toPrefix + k.slice(fromPrefix.length);
        store.set(to, store.get(k)); store.delete(k); mapping.push({ from: k, to });
      }
      return { renamed: mapping.length, mapping };
    },
  });
}

// Rama Judicial falsa: la verificación automática consulta el portal real del
// gobierno, que no se puede controlar desde una prueba. Aquí devuelve siempre
// el mismo proceso y la misma última actuación.
function instalarRamaJudicialFalsa() {
  const rama = require('../src/services/ramaJudicial');
  Object.assign(rama, {
    async buscarPorRadicado() { return { idProceso: 777001 }; },
    // La lista completa (la más reciente primero): de ahí sale el historial del portal.
    async actuaciones() {
      return [
        { fechaActuacion: '2026-05-25T00:00:00', actuacion: 'Oficio Enviado Virtualmente', anotacion: 'RADICACION OFICIO 629' },
        { fechaActuacion: '2026-05-10T00:00:00', actuacion: 'Auto admite demanda', anotacion: 'SE ADMITE LA DEMANDA' },
        { fechaActuacion: '2026-04-20T00:00:00', actuacion: 'Radicación de proceso', anotacion: 'ACTA DE REPARTO' },
      ];
    },
    async ultimaActuacion() {
      return { fechaActuacion: '2026-05-25T00:00:00', actuacion: 'Oficio Enviado Virtualmente', anotacion: 'RADICACION OFICIO 629' };
    },
  });
}

const PASSWORD = 'E2eTest12345!';
const USERS = [
  { nombre: 'E2E Admin', email: 'e2e.admin@koop.test', rol: 'admin' },
  { nombre: 'E2E Abogado', email: 'e2e.abogado@koop.test', rol: 'abogado' },
  { nombre: 'E2E Abogado Dos', email: 'e2e.abogado2@koop.test', rol: 'abogado' },
  { nombre: 'E2E Cliente', email: 'e2e.cliente@koop.test', rol: 'cliente' },
];

async function recreateDatabase() {
  const admin = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'root',
    password: process.env.PGPASSWORD || 'root',
    database: 'postgres',
  });
  await admin.connect();
  await admin.query(
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [DB]
  );
  await admin.query(`DROP DATABASE IF EXISTS "${DB}"`);
  await admin.query(`CREATE DATABASE "${DB}"`);
  await admin.end();
}

async function seedUsers() {
  const bcrypt = require('bcrypt');
  const usersRepo = require('../src/repositories/users');
  const catalogos = require('../src/repositories/catalogos');
  const roles = await catalogos.roles.findAll();
  const password_hash = await bcrypt.hash(PASSWORD, 4);
  for (const u of USERS) {
    const user = await usersRepo.create({ nombre: u.nombre, email: u.email, password_hash, active: true }, null);
    const rol = roles.find((r) => r.nombre === u.rol);
    if (!rol) throw new Error(`Rol ${u.rol} no existe en el catálogo`);
    await usersRepo.addRole(user.id, rol.id, null);
  }
}

(async () => {
  await recreateDatabase();
  await require('../src/db/client').getDb(); // crea schema + seed + migraciones
  await seedUsers();
  instalarS3Falso();
  instalarRamaJudicialFalsa();
  console.log(`[e2e] base ${DB} lista, arrancando API en el puerto ${process.env.PORT}`);
  require('../src/index.js');
})().catch((e) => { console.error('[e2e] no se pudo preparar el entorno:', e); process.exit(1); });
