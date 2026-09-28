'use strict';
// Quien puede tocar que en el Kanban.
//
// Antes cualquier usuario con sesion podia editar o borrar tableros y columnas
// ajenos (los endpoints solo pedian estar autenticado). Ahora:
//  - Ver un tablero y mover sus tarjetas: su propietario, cualquiera si el
//    tablero es publico, o quien fue invitado.
//  - Cambiar la estructura (renombrar, borrar, columnas, invitar): solo el
//    propietario (o un administrador).
// Un tablero al que no se tiene acceso responde 404, como el resto de la app.
const { kanban } = require('../../repositories');

function esAdmin(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  return roles.includes('admin') || roles.includes('super_admin');
}

// resolver: (req) => id del tablero (o null si no existe la cosa pedida).
function conAcceso(resolver) {
  return async (req, res, next) => {
    try {
      const idTablero = await resolver(req);
      if (!idTablero) return res.status(404).json({ message: 'No encontrado.' });
      if (esAdmin(req) || await kanban.tieneAccesoTablero(Number(idTablero), Number(req.user.sub))) return next();
      return res.status(404).json({ message: 'No encontrado.' });
    } catch (err) { return next(err); }
  };
}

function soloPropietario(resolver) {
  return async (req, res, next) => {
    try {
      const idTablero = await resolver(req);
      const tablero = idTablero ? await kanban.findTableroById(Number(idTablero)) : null;
      if (!tablero) return res.status(404).json({ message: 'No encontrado.' });
      if (esAdmin(req) || Number(tablero.id_usuario_propietario) === Number(req.user.sub)) return next();
      // Si lo puede ver, se le dice que no puede modificarlo; si no, ni existe.
      if (await kanban.tieneAccesoTablero(tablero.id, Number(req.user.sub))) {
        return res.status(403).json({ message: 'Solo quien creó el tablero puede modificarlo.' });
      }
      return res.status(404).json({ message: 'No encontrado.' });
    } catch (err) { return next(err); }
  };
}

const deTablero = (req) => Number(req.params.id);
const deColumna = async (req) => (await kanban.findColumnaById(Number(req.params.id)))?.id_tablero ?? null;
const dePosicion = (req) => kanban.findTableroIdDePosicion(Number(req.params.id));
const deEstadoColumna = (req) => kanban.findTableroIdDeEstadoColumna(Number(req.params.id));
const deCuerpo = (req) => Number(req.body?.id_tablero) || null;

module.exports = {
  conAcceso, soloPropietario, deTablero, deColumna, dePosicion, deEstadoColumna, deCuerpo,
};
