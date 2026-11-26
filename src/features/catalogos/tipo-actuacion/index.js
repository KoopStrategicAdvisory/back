'use strict';
const express = require('express');
const router  = express.Router();
const { authenticate, requireRoles } = require('../../../middleware/auth');
const { catalogos } = require('../../../repositories');
const { makeCatalogSlices } = require('../_make-catalog-slices');

// Listar, ver, editar y borrar tipos: como el resto de catálogos. Crear un tipo nuevo, en cambio, también
// lo puede hacer un abogado (para registrar algo que todavía no está en la lista sin esperar a un
// administrador). Solo se aceptan nombre, descripción y clase: lo demás se ignora.
const CLASES = ['procesal', 'gestion'];

for (const slice of makeCatalogSlices(catalogos.tipoActuacion).filter((s) => !(s.method === 'POST' && s.path === '/')))
  router[slice.method.toLowerCase()](slice.path, ...slice.middleware, slice.handler);

router.post('/', authenticate, requireRoles('admin', 'lawyer'), async (req, res, next) => {
  try {
    const nombre = String(req.body?.nombre || '').trim().replace(/\s+/g, ' ').slice(0, 150);
    if (!nombre) return res.status(400).json({ message: 'El nombre del tipo es obligatorio.' });
    const clase = CLASES.includes(req.body?.clase) ? req.body.clase : 'procesal';
    // Si ya existe uno con ese nombre (sin importar mayúsculas), se devuelve ese en vez de duplicarlo.
    const existentes = await catalogos.tipoActuacion.findAll({ active: true });
    const igual = existentes.find((t) => String(t.nombre).toLowerCase() === nombre.toLowerCase());
    if (igual) return res.status(200).json(igual);
    const descripcion = req.body?.descripcion ? String(req.body.descripcion).trim().slice(0, 500) : null;
    const row = await catalogos.tipoActuacion.create({ nombre, descripcion, clase }, req.user.sub);
    res.status(201).json(row);
  } catch (err) { next(err); }
});

module.exports = router;
