'use strict';
const { renderCorreo, esc } = require('../../src/services/plantillaCorreo');

describe('plantilla base de correo de KOOP', () => {
  test('lleva el encabezado y el pie con el logo, como imágenes adjuntas en línea', () => {
    const { html, attachments } = renderCorreo({ titulo: 'Hola' });
    expect(html).toContain('cid:koop-encabezado');
    expect(html).toContain('cid:koop-pie');
    expect(attachments.map((a) => a.content_id).sort()).toEqual(['koop-encabezado', 'koop-pie']);
    for (const a of attachments) {
      expect(a.content_type).toBe('image/png');
      expect(Buffer.from(a.content, 'base64').subarray(1, 4).toString()).toBe('PNG');
    }
  });

  test('todo lo que escriben las personas se escapa (no se cuela HTML)', () => {
    const { html } = renderCorreo({
      titulo: 'Tarea <script>alert(1)</script>',
      parrafos: ['<b>negrita</b> & más'],
      datos: [['Tarea', '"><img src=x onerror=alert(1)>']],
      boton: { texto: 'Ir', url: 'https://koop.test/a?x=1&y="2"' },
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;b&gt;negrita&lt;/b&gt; &amp; más');
    expect(html).toContain('href="https://koop.test/a?x=1&amp;y=&quot;2&quot;"');
    expect(esc(null)).toBe('');
  });

  test('las filas de datos vacías no se muestran y sin datos no hay tarjeta', () => {
    const con = renderCorreo({ titulo: 'x', datos: [['Expediente', 'KOOP-1'], ['Prioridad', null], ['Juzgado', '  ']] }).html;
    expect(con).toContain('KOOP-1');
    expect(con).not.toContain('Prioridad');
    expect(con).not.toContain('Juzgado');
    expect(renderCorreo({ titulo: 'x', datos: [['A', '']] }).html).not.toContain('border-left:4px');
  });

  test('el botón solo aparece si hay enlace', () => {
    expect(renderCorreo({ titulo: 'x' }).html).not.toContain('<a href');
    expect(renderCorreo({ titulo: 'x', boton: { texto: 'Abrir', url: 'https://koop.test' } }).html).toContain('>Abrir</a>');
  });
});
