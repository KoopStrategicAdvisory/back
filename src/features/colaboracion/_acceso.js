'use strict';
// Reglas de acceso de comentarios y adjuntos (solo equipo; el router ya corta a
// los clientes). Un comentario o adjunto cuelga de una tarea o de una etapa, y
// cada una cuelga de un expediente: quien no ve todos los expedientes solo
// puede tocar lo de los suyos. Lo ajeno responde 404, igual que en el resto.
const { assertOwnExpediente, assertTareaEquipo, puedeVerTodosLosExpedientes } = require('../../middleware/clientScope');
const { tareas, expedientes } = require('../../repositories');

const noEncontrado = (res) => { res.status(404).json({ message: 'No encontrado.' }); return false; };

async function permitirEntidad(req, res, { id_tarea, id_expediente_etapa } = {}) {
  let idExpediente = null;
  if (id_tarea) {
    const tarea = await tareas.findById(Number(id_tarea));
    if (!tarea) return noEncontrado(res);
    // La persona a la que se le asigno la tarea tambien puede comentarla.
    const expTarea = await expedientes.findById(tarea.id_expediente);
    return assertTareaEquipo(req, res, tarea, expTarea);
  } else if (id_expediente_etapa) {
    const etapa = await expedientes.findEtapaById(Number(id_expediente_etapa));
    if (!etapa) return noEncontrado(res);
    idExpediente = etapa.id_expediente;
  } else {
    // Sin tarea ni etapa no hay a que expediente atarlo: solo quien ve todo.
    if (puedeVerTodosLosExpedientes(req)) return true;
    res.status(400).json({ message: 'Indica la tarea o la etapa.' });
    return false;
  }
  const exp = await expedientes.findById(idExpediente);
  if (!exp) return noEncontrado(res);
  return assertOwnExpediente(req, res, exp.id_usuario);
}

function esAdmin(req) {
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toLowerCase()) : [];
  return roles.includes('admin') || roles.includes('super_admin');
}

// Editar o borrar lo escrito por otra persona no se permite (salvo admin).
function permitirAutor(req, res, idAutor) {
  if (esAdmin(req) || Number(idAutor) === Number(req.user?.sub)) return true;
  res.status(403).json({ message: 'Solo quien lo escribió puede modificarlo.' });
  return false;
}

module.exports = { permitirEntidad, permitirAutor };
