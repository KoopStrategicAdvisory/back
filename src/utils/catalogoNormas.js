'use strict';
// Cómo se llama cada norma en el día a día: abreviaturas y nombres que la gente escribe en el
// buscador, de qué tipo es y en qué orden aparece cuando un mismo número existe en varias.
// Los alias van escritos "como se normalizan" (minúsculas, sin tildes, sin puntos): "c.g.p." -> "c g p".
// Para sumar una norma nueva: importar su JSON y agregar aquí una línea con su código.
module.exports = {
  CN:    { tipo: 'constitucion', prioridad: 1,  alias: ['cn', 'c n', 'cp', 'c p', 'constitucion', 'constitucion politica', 'constitucion politica de colombia', 'const'] },
  CGP:   { tipo: 'codigo', prioridad: 10, alias: ['cgp', 'c g p', 'codigo general del proceso', 'codigo general de proceso'] },
  CC:    { tipo: 'codigo', prioridad: 11, alias: ['cc', 'c c', 'cciv', 'codigo civil'] },
  CCO:   { tipo: 'codigo', prioridad: 12, alias: ['cco', 'c co', 'ccom', 'codigo de comercio'] },
  CP:    { tipo: 'codigo', prioridad: 13, alias: ['cp', 'c p', 'cpen', 'codigo penal'] },
  CPP:   { tipo: 'codigo', prioridad: 14, alias: ['cpp', 'c p p', 'codigo de procedimiento penal'] },
  CST:   { tipo: 'codigo', prioridad: 15, alias: ['cst', 'c s t', 'codigo sustantivo del trabajo', 'codigo sustantivo de trabajo'] },
  CPTSS: { tipo: 'codigo', prioridad: 16, alias: ['cpt', 'cpts', 'cptss', 'cpl', 'codigo procesal del trabajo', 'codigo procesal del trabajo y de la seguridad social'] },
  CPACA: { tipo: 'codigo', prioridad: 17, alias: ['cpaca', 'cpc a', 'codigo de procedimiento administrativo', 'codigo de procedimiento administrativo y de lo contencioso administrativo'] },
  ET:    { tipo: 'codigo', prioridad: 18, alias: ['et', 'e t', 'estatuto tributario'] },
  L2213: { tipo: 'ley', prioridad: 30, alias: ['l2213', 'decreto 806', 'decreto 806 de 2020', 'decreto legislativo 806', 'decreto legislativo 806 de 2020', 'dl 806', 'tic judiciales'] },
};
