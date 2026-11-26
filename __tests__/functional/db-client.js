'use strict';
const path = require('path');
const fs   = require('fs');

let _db = null;

async function getDb() {
  if (_db) return _db;

  const { PGlite } = await import('@electric-sql/pglite');
  _db = new PGlite(); // in-memory, no dataDir
  await _db.waitReady;

  await _bootstrap(_db);
  return _db;
}

async function _bootstrap(db) {
  const { rows } = await db.query(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'users'
    ) AS ready
  `);
  // Espeja exactamente el bootstrap real (src/db/client.js): schema.sql y
  // luego cada migración idempotente. Sin esto, las pruebas funcionales
  // corren contra un esquema más viejo que el real y no detectan columnas
  // que solo viven en las migraciones (como iter_procesal_plantilla.id_calidad_actor).
  const migraciones = ['seguimiento-diario.sql', 'sistema-usuario.sql', 'etapas-calidad.sql', 'calendario-tablas.sql', 'calendario-duracion.sql', 'tareas-hora.sql', 'preferencias-usuario.sql', 'visibilidad-cliente.sql', 'roles-emprendedor.sql', 'retirar-seguimiento-terminados.sql', 'confirmacion-tareas.sql', 'documentos-paginas.sql', 'documentos-nombres-utf8.sql', 'normas.sql', 'actuaciones-bitacora.sql', 'calendario-recordatorio.sql', 'rama-errores.sql', 'correo-contraparte.sql', 'tareas-aviso-vencimiento.sql', 'avisos-usuario.sql', 'textos-largos.sql', 'recordatorio-aviso.sql', 'historial-radicado.sql', 'planes-consumo.sql', 'pagos-plan.sql', 'oauth-identidades.sql', 'papelera-documentos.sql'];
  if (rows[0].ready) {
    for (const m of migraciones) await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db', m), 'utf8'));
    return;
  }

  const sql = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');
  await db.exec(sql);
  for (const m of migraciones) await db.exec(fs.readFileSync(path.join(__dirname, '../../src/db', m), 'utf8'));
}

async function withUser(userId, fn) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    if (userId != null) {
      await tx.query(`SELECT set_config('app.user_id', $1, true)`, [String(userId)]);
    }
    return fn(tx);
  });
}

module.exports = { getDb, withUser };
