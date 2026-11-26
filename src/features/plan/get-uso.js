'use strict';
const { authenticate, requireRoles } = require('../../middleware/auth');
const { planes: repo } = require('../../repositories');
const { suscripcionEfectiva } = require('../../services/consumoPlan');
const { GB } = require('../../services/planes');

// Manejo del almacenamiento de la firma: cuánto se está usando (cuenta para el plan), cuánto hay
// guardado en total (incluye lo eliminado que se conserva) y el detalle por cada persona.
// Solo administración: muestra cuánto sube cada miembro del equipo.
async function handler(req, res, next) {
  try {
    const [sus, resumen, usuarios] = await Promise.all([
      suscripcionEfectiva(), repo.resumenAlmacenamiento(), repo.usoPorUsuario(),
    ]);
    const cuota = Number(sus.almacenamiento_gb) * GB;
    const pct = (b) => (cuota ? Math.round((b / cuota) * 1000) / 10 : 0);
    res.json({
      cuotaBytes: cuota,
      resumen: { ...resumen, porcentajePlan: pct(resumen.bytesUsando) },
      usuarios: usuarios.map((u) => ({
        ...u,
        porcentajePlan: pct(u.bytesUsando),
        porcentajeFirma: resumen.bytesUsando ? Math.round((u.bytesUsando / resumen.bytesUsando) * 1000) / 10 : 0,
      })),
    });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'GET', path: '/uso',
  middleware: [authenticate, requireRoles('admin')],
  handler,
};
