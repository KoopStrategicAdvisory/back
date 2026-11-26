'use strict';

// Un usuario cuyo UNICO rol es 'cliente' (ningun rol de staff) solo debe ver
// su propio expediente y lo que cuelga de el — nunca el de otro cliente.
// Sin este middleware, cualquier autenticado con rol 'cliente' podia listar
// TODOS los expedientes/tareas/documentos de la firma con solo cambiar el
// id_expediente en la query o en la URL (los endpoints ya construidos solo
// chequeaban authenticate(), no de quien era cada fila).

const STAFF_ROLES = new Set([
  'admin', 'super_admin', 'socio', 'abogado', 'asociado', 'junior',
  'paralegal', 'secretario', 'contador', 'emprendedor',
]);

function isClientOnly(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  if (roles.length === 0) return false;
  return roles.every((r) => !STAFF_ROLES.has(r));
}

// Para validar a quien se le puede asignar trabajo (responsable de una tarea,
// etc.): a diferencia de isClientOnly (que mira el token del que hace la
// peticion), esta recibe los roles de OTRO usuario (p.ej. de users.getRoles)
// para confirmar que sea alguien del equipo, no un cliente ni alguien sin
// ningun rol asignado todavia.
function tieneRolDeEquipo(roles) {
  const nombres = Array.isArray(roles) ? roles.map((r) => String(r?.nombre ?? r).toLowerCase()) : [];
  return nombres.some((r) => STAFF_ROLES.has(r));
}

// Quien tiene al menos un rol de equipo. A diferencia de !isClientOnly, un
// usuario SIN ningun rol (p.ej. un registro que aun no fue activado) no cuenta:
// las pantallas internas (tareas, finanzas, Kanban...) son solo para el equipo.
function esStaff(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  return roles.some((r) => STAFF_ROLES.has(r));
}

// Middleware: corta con 403 a cualquiera que no sea del equipo (clientes y
// cuentas sin rol). Se usa en todo lo que es trabajo interno de la firma.
function requireStaff(req, res, next) {
  if (!esStaff(req)) return res.status(403).json({ message: 'No autorizado.' });
  next();
}

function clienteIdOf(req) {
  const id = req.user?.id_cliente;
  return id != null ? Number(id) : null;
}

// Quien ve TODOS los expedientes de la firma, no solo los que le tocan como
// abogado responsable: admin/super_admin (supervision), socio (dueño de la
// firma — hoy solo estaba anotado como comentario en seed.sql, nunca
// implementado) y paralegal (apoyo transversal a cualquier expediente, no
// suele ser responsable de ninguno) y secretario (agenda, notificaciones y
// documentos de todos los casos; nunca es abogado responsable). El resto del
// staff (abogado, asociado, junior, contador) solo ve lo suyo.
const VE_TODO_EXPEDIENTES_ROLES = new Set(['admin', 'super_admin', 'socio', 'paralegal', 'secretario']);

function puedeVerTodosLosExpedientes(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  return roles.some((r) => VE_TODO_EXPEDIENTES_ROLES.has(r));
}

// Para GET /expedientes (lista): si el usuario es solo-cliente, valida que
// tenga cliente vinculado y deja el id disponible en req.forcedIdCliente
// para que el handler lo use en vez de lo que venga en la query (se hace asi,
// sin mutar req.query, porque en Express 5 req.query es un getter que se
// recalcula en cada acceso — mutarlo en un middleware no persiste al handler).
function scopeExpedientesQuery(req, res, next) {
  if (isClientOnly(req)) {
    const idCliente = clienteIdOf(req);
    if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
    req.forcedIdCliente = idCliente;
    return next();
  }
  // Staff que no ve todos los expedientes: se acota a los propios sin
  // importar que id_usuario venga en la query (igual que forcedIdCliente,
  // esto PISA cualquier valor pedido — si no, un abogado podia ver los de
  // otro con solo poner su id). Antes esto era una convencion del frontend
  // (MisExpedientes), no algo forzado por el servidor.
  if (!puedeVerTodosLosExpedientes(req)) {
    req.forcedIdUsuario = Number(req.user?.sub);
  }
  next();
}

// Para endpoints que reciben id_expediente por query (tareas, actuaciones,
// audiencias, documentos): exige el parametro y verifica que ese expediente
// sea del cliente autenticado (o, si no es cliente, que el staff que pregunta
// sea el abogado responsable de ese expediente o pueda ver todos) antes de
// dejar pasar la peticion. Si no viene id_expediente y quien pregunta es
// staff que no ve todo, deja pasar sin bloquear — el propio handler acota
// "todo lo mio" con id_expediente_in antes de consultar el repositorio.
function requireOwnExpedienteQuery(findExpedienteById) {
  return async (req, res, next) => {
    const idExpediente = req.query.id_expediente ? Number(req.query.id_expediente) : null;

    if (isClientOnly(req)) {
      const idCliente = clienteIdOf(req);
      if (!idCliente) return res.status(403).json({ message: 'Tu cuenta no está vinculada a ningún cliente.' });
      if (!idExpediente) return res.status(400).json({ message: 'id_expediente es requerido.' });
      try {
        const exp = await findExpedienteById(idExpediente);
        if (!exp || Number(exp.id_cliente) !== idCliente) {
          return res.status(404).json({ message: 'No encontrado.' });
        }
        return next();
      } catch (err) { return next(err); }
    }

    if (puedeVerTodosLosExpedientes(req) || !idExpediente) return next();

    try {
      const exp = await findExpedienteById(idExpediente);
      if (!exp || Number(exp.id_usuario) !== Number(req.user?.sub)) {
        return res.status(404).json({ message: 'No encontrado.' });
      }
      next();
    } catch (err) { next(err); }
  };
}

// Para GET /:id de una fila ya cargada (expediente, documento, tarea...):
// confirma que pertenezca al cliente autenticado. Devuelve 404 (no 403) para
// no revelar que la fila existe si es de otro cliente. Responde y retorna
// false si debe cortar la ejecucion; true si puede seguir.
function assertOwnCliente(req, res, rowIdCliente) {
  if (!isClientOnly(req)) return true;
  const idCliente = clienteIdOf(req);
  if (!idCliente || Number(rowIdCliente) !== idCliente) {
    res.status(404).json({ message: 'No encontrado.' });
    return false;
  }
  return true;
}

// Analogo a assertOwnCliente pero para "soy el abogado responsable de este
// expediente" — se usa DESPUES de assertOwnCliente (o cuando no aplica,
// porque quien pregunta no es cliente). No hace nada si quien pregunta es
// cliente (ya lo resolvio assertOwnCliente) o si puede ver todos.
function assertOwnExpediente(req, res, idUsuarioResponsable) {
  if (isClientOnly(req) || puedeVerTodosLosExpedientes(req)) return true;
  if (Number(idUsuarioResponsable) !== Number(req.user?.sub)) {
    res.status(404).json({ message: 'No encontrado.' });
    return false;
  }
  return true;
}

// Acceso del EQUIPO a una tarea ya cargada: quien ve todo, el abogado responsable
// del expediente, o la persona a la que se la asignaron (delegar: el socio le da
// una tarea al asociado aunque el expediente sea del socio). Lo demas: 404.
function assertTareaEquipo(req, res, tarea, expediente) {
  if (puedeVerTodosLosExpedientes(req)) return true;
  const yo = Number(req.user?.sub);
  if (Number(expediente?.id_usuario) === yo || Number(tarea?.id_usuario_asignado) === yo) return true;
  res.status(404).json({ message: 'No encontrado.' });
  return false;
}

module.exports = {
  STAFF_ROLES,
  assertTareaEquipo,
  isClientOnly,
  esStaff,
  requireStaff,
  tieneRolDeEquipo,
  clienteIdOf,
  puedeVerTodosLosExpedientes,
  scopeExpedientesQuery,
  requireOwnExpedienteQuery,
  assertOwnCliente,
  assertOwnExpediente,
};
