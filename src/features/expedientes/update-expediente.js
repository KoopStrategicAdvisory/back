'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const { assertOwnExpediente, tieneRolDeEquipo } = require('../../middleware/clientScope');
const validate = require('../../middleware/validate');
const AppError = require('../../errors/AppError');
const { expedientes, users } = require('../../repositories');
const { getDb } = require('../../db/client');
const { renamePrefix, documentoPrefix } = require('../../services/s3');

// Este PUT se usa tanto para el formulario completo de edicion (que siempre manda
// contraparte y correo del juzgado, validados como obligatorios en el frontend) como
// para actualizaciones parciales de un solo campo (p.ej. cambiar solo id_estado_proceso
// desde el detalle del expediente) — por eso aqui solo se valida el formato de los
// campos que vengan, sin exigir que esten presentes.
const rules = [
  body('contraparte').optional({ checkFalsy: true }).trim().isLength({ max: 255 })
    .withMessage('La contraparte no puede superar los 255 caracteres.'),
  body('id_usuario').optional().isInt({ min: 1 }).withMessage('El abogado responsable no es válido.'),
  body('correo_juzgado').optional({ checkFalsy: true }).trim().isEmail()
    .withMessage('El correo del juzgado/entidad no es válido.'),
  body('correo_contraparte').optional({ checkFalsy: true }).trim().isEmail()
    .withMessage('El correo de la contraparte no es válido.'),
  body('direccion_juzgado').optional({ checkFalsy: true }).trim().isLength({ max: 255 })
    .withMessage('La dirección del juzgado no puede superar los 255 caracteres.'),
];

async function handler(req, res, next) {
  try {
    const id = Number(req.params.id);
    const before = await expedientes.findById(id);
    if (!before) throw new AppError(404, 'Expediente no encontrado.');
    if (!assertOwnExpediente(req, res, before.id_usuario)) return;

    // Cambiar el abogado responsable: solo quien supervisa (admin o socio) y solo a
    // alguien del equipo. Antes el responsable quedaba fijo para siempre en quien
    // creo el expediente (una secretaria, un abogado que se fue...).
    if (req.body.id_usuario !== undefined && Number(req.body.id_usuario) !== Number(before.id_usuario)) {
      const roles = (req.user.roles || []).map((r) => String(r).toLowerCase());
      if (!roles.some((r) => ['admin', 'super_admin', 'socio'].includes(r))) {
        throw new AppError(403, 'Solo un administrador o un socio puede cambiar el abogado responsable.');
      }
      const nuevo = await users.findById(Number(req.body.id_usuario));
      if (!nuevo || nuevo.active === false) throw new AppError(400, 'La persona elegida no existe o está desactivada.');
      if (!tieneRolDeEquipo(nuevo.roles)) throw new AppError(400, 'El responsable tiene que ser alguien del equipo, no un cliente.');
    }
    const row = await expedientes.update(id, req.body, req.user.sub);
    if (!row) throw new AppError(404, 'Expediente no encontrado.');

    // La carpeta en S3 se llama como el numero_de_expediente — si ese numero
    // cambio (p.ej. se corrigio un error de tipeo en año/secuencia), los
    // documentos ya subidos quedarian bajo el nombre viejo. Se renombra el
    // prefijo completo y se actualiza url_storage de cada documento afectado.
    // Best-effort: si S3 falla no se revierte el cambio del numero, solo
    // queda para corregir a mano despues.
    if (before && row.numero_de_expediente && before.numero_de_expediente !== row.numero_de_expediente) {
      try {
        const fromPrefix = `${documentoPrefix(before.numero_de_expediente)}/`;
        const toPrefix = `${documentoPrefix(row.numero_de_expediente)}/`;
        const { mapping } = await renamePrefix({ fromPrefix, toPrefix });
        if (mapping.length) {
          const db = await getDb();
          for (const m of mapping) {
            await db.query('UPDATE documentos SET url_storage = $1 WHERE url_storage = $2', [m.to, m.from]);
          }
        }
      } catch (e) {
        console.error('[EXPEDIENTES] no se pudo renombrar la carpeta S3 de', before.numero_de_expediente, 'a', row.numero_de_expediente, ':', e.message);
      }
    }

    res.json(row);
  } catch (err) { next(err); }
}

module.exports = {
  method: 'PUT', path: '/:id',
  middleware: [authenticate, requireRoles('admin', 'lawyer'), ...rules, validate],
  handler,
};
