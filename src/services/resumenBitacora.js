'use strict';
// Resumen que abre la Bitácora Diaria (antes del detalle radicado por radicado): cuántos procesos se revisaron,
// cuáles tuvieron cambios (actuación nueva o término corriendo) y cuáles siguieron sin movimiento.

const NAVY = '#0d1b2a';
const GOLD = '#c9932a';
const GREY = '#5b6472';
const INK = '#222';
const LIGHT_RULE = '#e2e6ea';

const RESULTADO_LABEL = {
  sin_movimiento: 'Sin movimiento',
  actuacion_nueva: 'Actuación nueva',
  termino_corriendo: 'Término corriendo',
};

const recortar = (texto, max) => {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

const partes = (r) => {
  const cliente = r.nombre_cliente ? `${r.nombre_cliente}${r.calidad_cliente ? ` (${r.calidad_cliente})` : ''}` : '';
  return [cliente, r.nombre_contraparte].filter(Boolean).join('  vs.  ');
};

// Separa las filas del día en "con cambios" y "sin movimiento" y cuenta cada resultado. Todo lo que no sea
// "sin movimiento" cuenta como cambio (actuación nueva, término corriendo).
function resumirBitacora(rows) {
  const lista = Array.isArray(rows) ? rows : [];
  const sinMovimiento = lista.filter((r) => r.resultado === 'sin_movimiento');
  const cambios = lista.filter((r) => r.resultado !== 'sin_movimiento');
  return {
    total: lista.length,
    conteo: {
      actuacion_nueva: lista.filter((r) => r.resultado === 'actuacion_nueva').length,
      termino_corriendo: lista.filter((r) => r.resultado === 'termino_corriendo').length,
      sin_movimiento: sinMovimiento.length,
    },
    cambios,
    sinMovimiento,
  };
}

function frase(resumen) {
  const { total, conteo, cambios } = resumen;
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const cuerpo = cambios.length === 0
    ? 'Ninguno tuvo cambios.'
    : `${plural(cambios.length, 'tuvo cambios', 'tuvieron cambios')} (${[
      conteo.actuacion_nueva ? plural(conteo.actuacion_nueva, 'actuación nueva', 'actuaciones nuevas') : null,
      conteo.termino_corriendo ? plural(conteo.termino_corriendo, 'término corriendo', 'términos corriendo') : null,
    ].filter(Boolean).join(' y ')}).`;
  return `Se revisaron ${plural(total, 'proceso', 'procesos')} en seguimiento. ${cuerpo} ${plural(conteo.sin_movimiento, 'continuó sin movimiento', 'continuaron sin movimiento')}.`;
}

// Si no cabe lo siguiente en la página, pasa a una nueva.
function asegurarEspacio(doc, alto) {
  if (doc.y > doc.page.height - 70 - alto) { doc.addPage(); doc.y = 50; }
}

function subtitulo(doc, texto) {
  asegurarEspacio(doc, 40);
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text(texto, 50, doc.y);
  doc.moveDown(0.3);
}

// Dibuja el resumen justo debajo del encabezado. Termina con el título del detalle ("Detalle por radicado").
function dibujarResumen(doc, rows) {
  const resumen = resumirBitacora(rows);
  if (resumen.total === 0) return resumen;

  doc.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text('Resumen del día', 50, doc.y);
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(frase(resumen), 50, doc.y, { width: 495 });

  if (resumen.cambios.length) {
    subtitulo(doc, `Procesos con cambios (${resumen.cambios.length})`);
    resumen.cambios.forEach((r) => {
      asegurarEspacio(doc, 46);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY).text(`${r.numero_radicado}  ·  ${RESULTADO_LABEL[r.resultado] || r.resultado}`, 50, doc.y, { width: 495 });
      const p = partes(r);
      if (p) doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(p, 50, doc.y, { width: 495 });
      if (r.observacion) doc.font('Helvetica').fontSize(8.5).fillColor(INK).text(recortar(r.observacion, 260), 50, doc.y, { width: 495 });
      doc.moveDown(0.45);
    });
  }

  if (resumen.sinMovimiento.length) {
    subtitulo(doc, `Continúan sin movimiento (${resumen.sinMovimiento.length})`);
    resumen.sinMovimiento.forEach((r) => {
      asegurarEspacio(doc, 14);
      const linea = [r.numero_radicado, r.nombre_cliente, r.juzgado_o_autoridad_que_conoce].filter(Boolean).join('  ·  ');
      doc.font('Helvetica').fontSize(8.5).fillColor(INK).text(linea, 50, doc.y, { width: 495, height: 11, ellipsis: true });
      doc.moveDown(0.15);
    });
  }

  asegurarEspacio(doc, 60);
  doc.moveDown(0.8);
  doc.moveTo(50, doc.y).lineTo(545, doc.y).lineWidth(1.4).strokeColor(GOLD).stroke();
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(NAVY).text('Detalle por radicado', 50, doc.y);
  doc.moveDown(0.6);
  doc.strokeColor(LIGHT_RULE);
  return resumen;
}

module.exports = { resumirBitacora, dibujarResumen, frase };
