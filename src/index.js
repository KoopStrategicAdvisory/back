'use strict';
// Primero que todo: OpenTelemetry tiene que cargarse antes que express, http y pg.
require('./telemetria');
const express      = require('express');
const cors         = require('cors');
const cookieParser = require('cookie-parser');
const helmet       = require('helmet');
const dotenv       = require('dotenv');
const path         = require('path');
const yaml         = require('js-yaml');
const fs           = require('fs');

dotenv.config({ path: path.join(__dirname, '../.env') });

const { getDb } = require('./db/client');

const app = express();

try {
  console.log('[ENV] AWS_REGION =', process.env.AWS_REGION || '(undefined)');
} catch (_) {}

// Helmet con CSP relajada solo para la ruta /api/docs
app.use((req, res, next) => {
  if (req.path.startsWith('/api/docs')) return next();
  helmet()(req, res, next);
});
app.use(helmet.hidePoweredBy());

// OpenAPI spec + Scalar API Reference (CDN, sin dependencias ESM)
const swaggerSpec = yaml.load(fs.readFileSync(path.join(__dirname, '../swagger.yaml'), 'utf8'));

app.get('/api/openapi.json', (req, res) => res.json(swaggerSpec));

app.get('/api/docs', (req, res) => {
  res.type('text/html').send(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Koop API Docs</title>
  <style>body { margin: 0; }</style>
</head>
<body>
  <script
    id="api-reference"
    data-url="/api/openapi.json"
    data-configuration='${JSON.stringify({
      theme: 'purple',
      layout: 'modern',
      defaultHttpClient: { targetKey: 'javascript', clientKey: 'fetch' },
      authentication: { preferredSecurityScheme: 'BearerAuth' },
    })}'
  ></script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
</body>
</html>`);
});

// Detras del proxy del hosting (Heroku, etc.) hay que confiar en el para saber
// la IP real de quien llama (la usa el limitador de intentos). Se activa con
// TRUST_PROXY=1; sin proxy delante NO debe activarse (se podria falsear la IP).
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// CORS: solo las paginas de la propia firma pueden llamar a la API con la
// sesion. Antes se reflejaba CUALQUIER origen con cookies, y una pagina ajena
// que visitara alguien con sesion abierta podia pedir /auth/refresh y leer el
// token de acceso de la respuesta.
const { origenPermitido } = require('./middleware/cors-origins');
app.use(cors({
  origin: (origin, cb) => cb(null, origenPermitido(origin)),
  credentials: true,
}));
// Y una peticion que CAMBIA algo (POST/PUT/DELETE) desde un origen no permitido
// ni se ejecuta: el navegador la manda igual aunque no pueda leer la respuesta.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const esLectura = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (!esLectura && origin && !origenPermitido(origin, req.headers.host)) {
    return res.status(403).json({ message: 'Origen no permitido.' });
  }
  next();
});
app.use(express.json());
app.use(cookieParser());

// Request logger
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const routePath = req.route?.path;
    const pathLabel = routePath ? ((req.baseUrl || '') + routePath) : req.originalUrl;
    console.log('[ROUTE]', req.method, pathLabel, '->', res.statusCode, '(' + (Date.now() - start) + 'ms)');
  });
  next();
});

app.get('/api/ping', (req, res) => res.status(200).json({ ok: true, pong: 'api' }));

const PORT = process.env.PORT || 4000;

// Inicializar la conexion a Postgres y luego montar features
getDb()
  .then(() => {
    console.log('[db] Postgres listo');

    app.use('/api/auth',           require('./features/auth'));
    app.use('/api/catalogos',      require('./features/catalogos'));
    app.use('/api/clientes',       require('./features/clientes'));
    app.use('/api/users',          require('./features/users'));
    app.use('/api/expedientes',    require('./features/expedientes'));
    app.use('/api/iter-procesal',  require('./features/iter-procesal'));
    app.use('/api/tareas',         require('./features/tareas'));
    app.use('/api/actuaciones',    require('./features/actuaciones'));
    app.use('/api/notificaciones', require('./features/notificaciones'));
    app.use('/api/avisos',         require('./features/avisos'));
    app.use('/api/metricas',       require('./features/metricas'));
    app.use('/api/audiencias',     require('./features/audiencias'));
    app.use('/api/documentos',     require('./features/documentos'));
    app.use('/api/financiero',     require('./features/financiero'));
    app.use('/api/kanban',         require('./features/kanban'));
    app.use('/api/colaboracion',   require('./features/colaboracion'));
    app.use('/api/consultas-externas', require('./features/consultas-externas'));
    app.use('/api/calendario',     require('./features/calendario'));
    app.use('/api/auditoria',      require('./features/auditoria'));
    app.use('/api/busqueda',       require('./features/busqueda'));
    app.use('/api/normas',         require('./features/normas'));
    app.use('/api/plan',           require('./features/plan'));

    // Biblioteca jurídica: carga (o actualiza) los códigos de src/data/normas/*.json en la base.
    // Corre en segundo plano para no retrasar el arranque; solo reescribe lo que cambió.
    require('./repositories/normas').cargarDesdeArchivos().catch((e) => console.error('[normas] error al cargar:', e.message));

    // Error handler global — DEBE ir después de todas las rutas
    app.use(require('./middleware/error-handler'));

    // Verificacion diaria automatica de radicados de Rama Judicial (su API
    // publica no pide captcha, a diferencia de Fiscalia/SIUGJ/SuperFinanciera).
    // Corre todos los dias a las 11:00 am hora de Bogota (a esa hora ya hay actuaciones del dia en el portal); tambien se puede
    // disparar a mano desde POST /api/consultas-externas/verificar-rama-judicial.
    const cron = require('node-cron');
    const { verificarTodos } = require('./services/verificarRamaJudicial');
    cron.schedule('0 11 * * *', async () => {
      try {
        const resultado = await verificarTodos();
        console.log('[RAMA_JUDICIAL] verificacion automatica:', JSON.stringify(resultado));
      } catch (e) {
        console.error('[RAMA_JUDICIAL] error en verificacion automatica:', e.message);
      }
    }, { timezone: 'America/Bogota' });

    // Aviso por correo de tareas que vencen hoy o en los próximos 2 días: todos los días a las 7:30 am (Bogotá).
    const { avisarTareasPorVencer } = require('./services/notificacionesCorreo');
    cron.schedule('30 7 * * *', async () => {
      try {
        console.log('[CORREO] avisos de tareas por vencer:', JSON.stringify(await avisarTareasPorVencer()));
      } catch (e) {
        console.error('[CORREO] error en el aviso de tareas por vencer:', e.message);
      }
    }, { timezone: 'America/Bogota' });

    // Recordatorios del calendario: se revisan cada minuto (hora de Bogotá) y cada uno avisa por correo a su hora,
    // o con la anticipación elegida. Solo hace algo si el evento "recordatorio" está encendido en CORREO_EVENTOS.
    const { enviarRecordatorios } = require('./services/notificacionesCorreo');
    let revisandoRecordatorios = false;
    cron.schedule('* * * * *', async () => {
      if (revisandoRecordatorios) return;
      revisandoRecordatorios = true;
      try {
        const r = await enviarRecordatorios();
        if (r.enviados || r.errores) console.log('[CORREO] recordatorios:', JSON.stringify(r));
      } catch (e) {
        console.error('[CORREO] error al revisar los recordatorios:', e.message);
      } finally {
        revisandoRecordatorios = false;
      }
    }, { timezone: 'America/Bogota' });

    // Papelera: todos los dias a las 3:00 am (Bogota) se borran de S3 los archivos de
    // documentos y expedientes eliminados hace mas de PAPELERA_DIAS dias (30 por defecto).
    const { purgarPapelera } = require('./services/papelera');
    cron.schedule('0 3 * * *', async () => {
      try {
        const r = await purgarPapelera();
        if (r.purgados || r.errores) console.log('[PAPELERA] purga diaria:', JSON.stringify(r));
      } catch (e) {
        console.error('[PAPELERA] error en la purga diaria:', e.message);
      }
    }, { timezone: 'America/Bogota' });

    app.listen(PORT, () => {
      console.log(`API escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[db] Error al inicializar PGlite:', err.message);
    process.exit(1);
  });
