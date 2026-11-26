#!/usr/bin/env node
'use strict';
// Auditoria de SOLO LECTURA: compara, carpeta por carpeta (documentos/KOOP-2026-N/),
// los objetos de S3 contra los registros de la tabla `documentos` y lista lo que
// sobra o falta. NO borra nada:
//   - en S3 solo usa ListObjectsV2 (con un cliente propio, sin funciones de borrado);
//   - en Postgres abre una transaccion READ ONLY y solo hace SELECT.
//
// Uso (desde C:\Workspace\koop\back, con el .env de la firma):
//   node scripts/auditar-huerfanos-s3.cjs                       todas las carpetas
//   node scripts/auditar-huerfanos-s3.cjs --carpeta KOOP-2026-7 solo una
//
// Deja el detalle en reports/huerfanos-s3-AAAA-MM-DD.csv para revisarlo y aprobar
// la limpieza. Categorias:
//   SIN_REGISTRO          el archivo esta en S3 pero ningun documento lo apunta (huerfano real)
//   ELIMINADO_SIN_FECHA   el documento se elimino antes de existir la papelera; la purga
//                         automatica NO lo toca
//   EN_PAPELERA           eliminado con fecha; la purga diaria lo borrara al cumplir el plazo
//   EXPEDIENTE_ELIMINADO  el documento esta activo pero su expediente fue eliminado
//   PURGADO_PERO_EXISTE   la base dice que ya se borro, pero sigue en S3 (revisar)
//   FALTA_EN_S3           documento activo cuyo archivo no esta en S3 (se veria roto en la app)

const path = require('path');
const fs = require('fs');

const PREFIJO = 'documentos/';

function carpetaDe(key) {
  const resto = String(key).startsWith(PREFIJO) ? key.slice(PREFIJO.length) : key;
  const i = resto.indexOf('/');
  return i === -1 ? '(raiz)' : resto.slice(0, i);
}

// Logica pura (se prueba sin S3 ni base): objetos [{Key, Size, LastModified}] y
// filas [{id, url_storage, active, fecha_eliminacion, fecha_purga, numero_de_expediente,
// expediente_activo}] -> hallazgos [{carpeta, categoria, key, id_documento, ...}].
function clasificar(objetos, filas) {
  const porKey = new Map();
  for (const f of filas) if (f.url_storage) porKey.set(f.url_storage, f);
  const enS3 = new Set();
  const hallazgos = [];

  for (const o of objetos) {
    if (!o.Key || o.Key.endsWith('/')) continue; // marcador de "carpeta"
    enS3.add(o.Key);
    const f = porKey.get(o.Key);
    const base = { carpeta: carpetaDe(o.Key), key: o.Key, tamano_bytes: o.Size ?? null,
      fecha_s3: o.LastModified ? new Date(o.LastModified).toISOString() : null };
    if (!f) { hallazgos.push({ ...base, categoria: 'SIN_REGISTRO', id_documento: null }); continue; }
    const extra = { id_documento: f.id, nombre_archivo: f.nombre_archivo ?? null,
      fecha_eliminacion: f.fecha_eliminacion ? new Date(f.fecha_eliminacion).toISOString() : null };
    if (f.fecha_purga) hallazgos.push({ ...base, ...extra, categoria: 'PURGADO_PERO_EXISTE' });
    else if (!f.active && !f.fecha_eliminacion) hallazgos.push({ ...base, ...extra, categoria: 'ELIMINADO_SIN_FECHA' });
    else if (!f.active) hallazgos.push({ ...base, ...extra, categoria: 'EN_PAPELERA' });
    else if (f.expediente_activo === false) hallazgos.push({ ...base, ...extra, categoria: 'EXPEDIENTE_ELIMINADO' });
  }

  for (const f of filas) {
    if (f.url_storage && f.active && !f.fecha_purga && !enS3.has(f.url_storage)) {
      hallazgos.push({ carpeta: carpetaDe(f.url_storage), key: f.url_storage, categoria: 'FALTA_EN_S3',
        id_documento: f.id, nombre_archivo: f.nombre_archivo ?? null });
    }
  }
  return hallazgos.sort((a, b) => a.carpeta.localeCompare(b.carpeta, 'es', { numeric: true })
    || a.categoria.localeCompare(b.categoria) || a.key.localeCompare(b.key));
}

function aCsv(hallazgos) {
  const cols = ['carpeta', 'categoria', 'key', 'id_documento', 'nombre_archivo', 'tamano_bytes', 'fecha_s3', 'fecha_eliminacion'];
  const esc = (v) => (v == null ? '' : /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...hallazgos.map((h) => cols.map((c) => esc(h[c])).join(','))].join('\n') + '\n';
}

async function listarS3(prefijo) {
  const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');
  const bucket = process.env.S3_BUCKET_NAME;
  if (!bucket || !process.env.AWS_REGION) throw new Error('Faltan S3_BUCKET_NAME o AWS_REGION en el .env');
  const client = new S3Client({ region: process.env.AWS_REGION });
  const objetos = [];
  let token;
  do {
    const r = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefijo, ContinuationToken: token, MaxKeys: 1000 }));
    objetos.push(...(r.Contents || []));
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return { bucket, objetos };
}

async function leerBase() {
  const { Client } = require('pg');
  const db = new Client({
    host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'root', password: process.env.PGPASSWORD || 'root',
    database: process.env.PGDATABASE || 'root',
  });
  await db.connect();
  try {
    await db.query('BEGIN TRANSACTION READ ONLY');
    // fecha_eliminacion / fecha_purga pueden no existir aun si el backend no se
    // ha reiniciado con la migracion de la papelera: se consultan solo si estan.
    const { rows: cols } = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'documentos'
         AND column_name IN ('fecha_eliminacion','fecha_purga')`);
    const tiene = new Set(cols.map((c) => c.column_name));
    const { rows } = await db.query(`
      SELECT d.id, d.url_storage, d.nombre_archivo, d.active,
             ${tiene.has('fecha_eliminacion') ? 'd.fecha_eliminacion' : 'NULL::timestamptz AS fecha_eliminacion'},
             ${tiene.has('fecha_purga') ? 'd.fecha_purga' : 'NULL::timestamptz AS fecha_purga'},
             e.numero_de_expediente, e.active AS expediente_activo
      FROM documentos d JOIN expediente e ON e.id = d.id_expediente`);
    await db.query('ROLLBACK');
    return rows;
  } finally {
    await db.end();
  }
}

async function main() {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const i = process.argv.indexOf('--carpeta');
  const carpeta = i !== -1 ? process.argv[i + 1] : null;
  const prefijo = carpeta ? `${PREFIJO}${carpeta}/` : PREFIJO;

  const [{ bucket, objetos }, filasTodas] = await Promise.all([listarS3(prefijo), leerBase()]);
  const filas = filasTodas.filter((f) => !f.url_storage || f.url_storage.startsWith(prefijo));
  const hallazgos = clasificar(objetos, filas);

  console.log(`\nBucket ${bucket}, prefijo ${prefijo}: ${objetos.length} objetos en S3, ${filas.length} registros en la base.`);
  console.log('SOLO LECTURA: no se borro ni se cambio nada.\n');
  const resumen = {};
  for (const h of hallazgos) {
    resumen[h.carpeta] ??= {};
    resumen[h.carpeta][h.categoria] = (resumen[h.carpeta][h.categoria] || 0) + 1;
  }
  if (!hallazgos.length) console.log('Todo cuadra: no hay huerfanos ni faltantes.');
  else console.table(resumen);

  const dir = path.join(__dirname, '..', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const archivo = path.join(dir, `huerfanos-s3-${new Date().toISOString().slice(0, 10)}.csv`);
  fs.writeFileSync(archivo, aCsv(hallazgos));
  console.log(`\nDetalle (${hallazgos.length} filas): ${archivo}`);
}

if (require.main === module) {
  main().catch((e) => { console.error('Error:', e.message); process.exit(1); });
}

module.exports = { clasificar, carpetaDe, aCsv };
