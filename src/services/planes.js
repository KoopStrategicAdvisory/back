'use strict';

// Catálogo de modelos de consumo de KOOP.
// - almacenamientoGb: opciones de almacenamiento que admite el plan (la primera es la de por defecto).
// - maxUsuarios: tope de usuarios INTERNOS (equipo de la firma, no clientes). null = sin tope.
// - minUsuarios: mínimo de usuarios internos para los que está pensado el plan (informativo).
const PLANES = [
  {
    codigo: 'individual',
    nombre: 'Individual',
    descripcion: 'Para un solo usuario con uso único, individual y de alcance limitado.',
    almacenamientoGb: [1],
    minUsuarios: 1,
    maxUsuarios: 1,
  },
  {
    codigo: 'estandar',
    nombre: 'Estándar',
    descripcion: 'Igual que el Individual, con más capacidad de almacenamiento.',
    almacenamientoGb: [3],
    minUsuarios: 1,
    maxUsuarios: 1,
  },
  {
    codigo: 'profesional',
    nombre: 'Profesional',
    descripcion: 'Para personas con alta demanda o pequeños equipos que comparten los mismos recursos.',
    almacenamientoGb: [30],
    minUsuarios: 1,
    maxUsuarios: 4,
  },
  {
    codigo: 'enterprise',
    nombre: 'Enterprise',
    descripcion: 'Para firmas pequeñas y grandes, con 5 o más usuarios internos.',
    almacenamientoGb: [50, 100],
    minUsuarios: 5,
    maxUsuarios: null,
  },
];

const GB = 1024 ** 3;

// Roles que NO son equipo interno de la firma (no cuentan para el tope de usuarios).
const ROLES_EXTERNOS = ['cliente', 'emprendedor'];

function buscarPlan(codigo) {
  return PLANES.find((p) => p.codigo === String(codigo || '').toLowerCase()) || null;
}

function esRolInterno(nombreRol) {
  return !ROLES_EXTERNOS.includes(String(nombreRol || '').toLowerCase());
}

// Precio mensual (COP) de un plan con cierta capacidad. Se configura por variables de entorno
// (PLAN_PRECIO_INDIVIDUAL, ..., PLAN_PRECIO_ENTERPRISE_50 / _100). null = precio por definir.
function precioMensual(codigo, gb) {
  const plan = buscarPlan(codigo);
  if (!plan) return null;
  const sufijo = plan.almacenamientoGb.length > 1 ? `_${gb}` : '';
  const valor = Number(process.env[`PLAN_PRECIO_${plan.codigo.toUpperCase()}${sufijo}`]);
  return Number.isFinite(valor) && valor > 0 ? valor : null;
}

// Catálogo con los precios del momento: { ...plan, precios: { [gb]: monto|null } }.
function catalogoConPrecios() {
  return PLANES.map((p) => ({
    ...p,
    precios: Object.fromEntries(p.almacenamientoGb.map((gb) => [gb, precioMensual(p.codigo, gb)])),
  }));
}

function formatoGb(bytes) {
  const gb = Number(bytes || 0) / GB;
  return gb >= 10 ? `${gb.toFixed(0)} GB` : `${gb.toFixed(2)} GB`;
}

module.exports = {
  PLANES, GB, ROLES_EXTERNOS, buscarPlan, esRolInterno, formatoGb, precioMensual, catalogoConPrecios,
};
