'use strict';
// Quien puede ver y tocar la plata de cada expediente.
//
// Antes, todos los endpoints de finanzas solo pedian estar logueado: un cliente
// del portal podia listar los honorarios y pagos de TODA la firma, y cualquier
// abogado los de expedientes que no eran suyos. Ahora:
//  - Leer: solo el equipo. Admin, socio, contador y paralegal ven todo; el
//    resto (abogado, asociado, junior, secretario) solo lo de sus expedientes.
//  - Escribir: admin, socio, contador y abogado. Un abogado solo en sus
//    expedientes. Asociado, junior, paralegal y secretario pueden consultar
//    pero no registrar ni cambiar montos.
// Lo que es de otro se responde 404 (no 403) para no revelar que existe.
const { authenticate, requireRoles } = require('../../middleware/auth');
const { requireStaff } = require('../../middleware/clientScope');
const { expedientes } = require('../../repositories');

const VE_TODAS_LAS_FINANZAS = new Set(['admin', 'super_admin', 'socio', 'contador', 'paralegal']);

function veTodasLasFinanzas(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  return roles.some((r) => VE_TODAS_LAS_FINANZAS.has(r));
}

// null = sin restriccion; si no, la lista de expedientes que le tocan.
async function expedientesVisibles(req) {
  if (veTodasLasFinanzas(req)) return null;
  return expedientes.findIdsByUsuario(Number(req.user.sub));
}

// Responde 404 y devuelve false si el expediente no existe o no es suyo.
async function permitirExpediente(req, res, idExpediente) {
  const exp = idExpediente ? await expedientes.findById(Number(idExpediente)) : null;
  if (!exp) { res.status(404).json({ message: 'No encontrado.' }); return false; }
  if (veTodasLasFinanzas(req) || Number(exp.id_usuario) === Number(req.user?.sub)) return true;
  res.status(404).json({ message: 'No encontrado.' });
  return false;
}

// Filtros comunes de las listas: valida id_expediente si viene, o acota a los
// expedientes propios si no viene.
async function filtroDeLista(req, res) {
  const { id_expediente } = req.query;
  if (id_expediente) {
    if (!(await permitirExpediente(req, res, id_expediente))) return null;
    return { id_expediente: Number(id_expediente) };
  }
  const ids = await expedientesVisibles(req);
  return ids ? { id_expediente_in: ids } : {};
}

const paginacion = (req) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  return { limit, offset };
};

const soloLectura = [authenticate, requireStaff];
const conEscritura = [authenticate, requireRoles('admin', 'socio', 'contador', 'abogado')];

module.exports = {
  veTodasLasFinanzas, permitirExpediente, filtroDeLista, paginacion, soloLectura, conEscritura,
};
