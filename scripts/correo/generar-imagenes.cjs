'use strict';
/**
 * Arma las dos imágenes del correo (encabezado y pie) con la misma composición del Word
 * "Formato escritos Koop": banda azul con curva naranja + logo, y la banda invertida abajo.
 * Se corre UNA vez (o si cambia el logo/diseño); el resultado queda en src/assets/correo/.
 *
 *   node scripts/correo/generar-imagenes.cjs
 *
 * Necesita Playwright (ya instalado en el front: v2/front). No toca bases de datos ni S3.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

function cargarPlaywright() {
  const candidatos = [
    'playwright-core', 'playwright',
    'C:/Workspace/koop/v2/front/node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core',
  ];
  for (const c of candidatos) { try { return require(c); } catch { /* siguiente */ } }
  throw new Error('No se encontró Playwright. Instálalo o corre el script desde un lugar que lo tenga.');
}

const CARPETA = path.join(__dirname, '..', '..', 'src', 'assets', 'correo');
const ANCHO = 640;                 // ancho del correo en pantalla (px)
const PPI = ANCHO / 8.5;           // la hoja carta del Word mide 8.5" de ancho
const LOGO = 1.667 * PPI;          // 1524000 EMU
const OLA_ALTO = 1.506 * PPI;      // 1377315 EMU

const PIEZAS = {
  // Encabezado: ola arriba y el logo a la derecha, bajando sobre la curva (0.488" más abajo que el borde de la ola).
  encabezado: { alto: 0.488 * PPI + LOGO, ola: { top: 0, giro: 0 }, logo: { left: 6.98 * PPI, top: 0.488 * PPI } },
  // Pie: la misma ola girada 180° abajo, y el logo a la izquierda, saliendo por encima.
  pie: { alto: 0.665 * PPI + OLA_ALTO, ola: { top: 0.665 * PPI, giro: 180 }, logo: { left: -0.1667 * PPI, top: 0 } },
};

(async () => {
  const { chromium } = cargarPlaywright();
  const browser = await chromium.launch({ channel: process.env.NAVEGADOR || 'chrome' });
  const urlOla = pathToFileURL(path.join(CARPETA, 'ola-koop.png')).href;
  const urlLogo = pathToFileURL(path.join(CARPETA, 'logo-koop.png')).href;
  for (const [nombre, p] of Object.entries(PIEZAS)) {
    const alto = Math.ceil(p.alto);
    const page = await browser.newPage({ viewport: { width: ANCHO, height: alto }, deviceScaleFactor: 2 });
    // Fondo transparente: así la imagen se funde con el correo aunque el lector (Gmail, modo oscuro, una extensión)
    // cambie el color de fondo. Solo el logo lleva una "insignia" blanca detrás para que se lea en cualquier fondo.
    const insignia = { left: p.logo.left + LOGO * 0.28, top: p.logo.top + LOGO * 0.23, width: LOGO * 0.44, height: LOGO * 0.58 };
    const html = `<!doctype html><body style="margin:0;background:transparent;width:${ANCHO}px;height:${alto}px;position:relative;overflow:hidden">
      <img src="${urlOla}" style="position:absolute;left:0;top:${p.ola.top}px;width:${ANCHO}px;height:${OLA_ALTO}px;transform:rotate(${p.ola.giro}deg)">
      <div style="position:absolute;left:${insignia.left}px;top:${insignia.top}px;width:${insignia.width}px;height:${insignia.height}px;background:#fff;border-radius:14px"></div>
      <img src="${urlLogo}" style="position:absolute;left:${p.logo.left}px;top:${p.logo.top}px;width:${LOGO}px;height:${LOGO}px">
    </body>`;
    const tmp = path.join(CARPETA, `_tmp-${nombre}.html`);
    fs.writeFileSync(tmp, html);
    await page.goto(pathToFileURL(tmp).href);
    await page.waitForLoadState('load');
    await page.screenshot({ omitBackground: true, path: path.join(CARPETA, `${nombre}.png`), clip: { x: 0, y: 0, width: ANCHO, height: alto } });
    fs.unlinkSync(tmp);
    await page.close();
    console.log(`${nombre}.png listo`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
