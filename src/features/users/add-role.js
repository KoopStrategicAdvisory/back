'use strict';
const { body } = require('express-validator');
const { authenticate, requireRoles } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const { users, catalogos, planes } = require('../../repositories');
const { esRolInterno } = require('../../services/planes');
const { assertCupoUsuarioInterno } = require('../../services/consumoPlan');

const rules = [body('id_rol').isInt({ min: 1 }).withMessage('id_rol requerido.')];

async function handler(req, res, next) {
  try {
    const idUsuario = Number(req.params.id);
    if (idUsuario === Number(req.user.sub)) {
      return res.status(403).json({ message: 'No puedes modificar tus propios roles.' });
    }
    const rol = await catalogos.roles.findById(Number(req.body.id_rol));
    if (!rol) return res.status(404).json({ message: 'Ese rol no existe.' });
    // Un rol desactivado (p. ej. "emprendedor") ya no se puede asignar.
    if (rol.active === false) return res.status(400).json({ message: 'Ese rol está desactivado y no se puede asignar.' });
    // El administrador del sistema solo lo nombra otro administrador del sistema:
    // sin esto, cualquier admin podía volverse (o volver a un cómplice) super_admin.
    const soySuperAdmin = (req.user.roles || []).map((r) => String(r).toLowerCase()).includes('super_admin');
    if (String(rol.nombre).toLowerCase() === 'super_admin' && !soySuperAdmin) {
      return res.status(403).json({ message: 'Solo un administrador del sistema puede asignar ese rol.' });
    }
    // Tope de usuarios internos del plan: solo cuenta cuando la persona pasa a ser del equipo.
    if (esRolInterno(rol.nombre) && !(await planes.esUsuarioInterno(idUsuario))) {
      await assertCupoUsuarioInterno();
    }
    const row = await users.addRole(idUsuario, rol.id, req.user.sub);
    res.status(201).json(row ?? { message: 'Rol ya asignado.' });
  } catch (err) { next(err); }
}

module.exports = {
  method: 'POST', path: '/:id/roles',
  middleware: [authenticate, requireRoles('admin'), ...rules, validate],
  handler,
};
