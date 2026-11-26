'use strict';
// Consulta diaria: cambiar la página (portal) donde se revisa un proceso que ya está en la lista, y/o cómo se revisa.
process.env.NODE_ENV = 'test';

jest.mock('../../src/db/client', () => {
  const path = require('path');
  return require(path.join(__dirname, '../functional/db-client'));
});

const { getDb } = require('../../src/db/client');
const { seedRoles, seedUser, seedMateria } = require('../functional/helpers');
const { cambiarRevision } = require('../../src/repositories/seguimientoDiario');
const radicados = require('../../src/repositories/radicadosPublicos');

const RAMA = 'Consulta de procesos Rama Judicial';
const FISCALIA = 'Consultas Fiscalía';
const SIUGJ = 'SIUGJ';
let db; let abogadoId; let comboId; let contador = 0;

beforeAll(async () => {
  db = await getDb();
  await seedRoles(db);
  ({ comboId } = await seedMateria(db));
  abogadoId = Number((await seedUser(db, { nombre: 'Abogada Cambio', email: 'cambio@test.com' })).id);
}, 60000);

// Un proceso en la lista diaria (en Rama Judicial, manual por defecto).
async function procesoEnLista({ modalidad = 'manual', conDespacho = true } = {}) {
  contador += 1;
  const radicado = `1100140030052039${String(contador).padStart(7, '0')}`;
  const { rows: [exp] } = await db.query(
    `INSERT INTO expediente (id_usuario, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre, numero_radicado_despacho)
     VALUES ($1, $2, $3, $4) RETURNING id`, [abogadoId, `KOOP-2039-${contador}`, comboId, conDespacho ? radicado : null]);
  const { rows: [rp] } = await db.query(
    `INSERT INTO expediente_radicado_publico (id_expediente, organismo, numero_radicado) VALUES ($1, $2, $3) RETURNING id`,
    [exp.id, RAMA, radicado]);
  await db.query(`INSERT INTO seguimiento_diario (id_radicado_publico, modalidad, id_usuario) VALUES ($1, $2, $3)`, [rp.id, modalidad, abogadoId]);
  return { idExpediente: Number(exp.id), idRadicado: Number(rp.id), radicado };
}

const enLista = async () => (await radicados.findAllActivos()).map((r) => ({ id: Number(r.id_radicado_publico), organismo: r.organismo, modalidad: r.modalidad, numero: r.numero_radicado }));

test('cambia el proceso de página: el radicado pasa a la nueva página y la anterior se cierra', async () => {
  const p = await procesoEnLista();
  const r = await cambiarRevision(p.idRadicado, { organismo: FISCALIA }, abogadoId);
  expect(r.id_radicado_publico).not.toBe(p.idRadicado);

  const lista = (await enLista()).filter((x) => x.numero === p.radicado);
  expect(lista).toHaveLength(1);                       // sigue una sola vez en la lista
  expect(lista[0]).toMatchObject({ id: r.id_radicado_publico, organismo: FISCALIA, modalidad: 'manual' });

  // lo viejo no se reescribe: el radicado anterior sigue diciendo Rama Judicial y su seguimiento quedó cerrado
  const { rows: [viejo] } = await db.query('SELECT organismo FROM expediente_radicado_publico WHERE id = $1', [p.idRadicado]);
  expect(viejo.organismo).toBe(RAMA);
  const { rows: abiertos } = await db.query('SELECT 1 FROM seguimiento_diario WHERE id_radicado_publico = $1 AND hasta IS NULL', [p.idRadicado]);
  expect(abiertos).toHaveLength(0);
});

test('se puede volver a la página anterior (se reactiva en vez de chocar)', async () => {
  const p = await procesoEnLista();
  const aFiscalia = await cambiarRevision(p.idRadicado, { organismo: FISCALIA }, abogadoId);
  const deVuelta = await cambiarRevision(aFiscalia.id_radicado_publico, { organismo: RAMA }, abogadoId);
  expect(deVuelta.id_radicado_publico).toBe(p.idRadicado);
  expect((await enLista()).filter((x) => x.numero === p.radicado)).toEqual([expect.objectContaining({ organismo: RAMA })]);
});

test('en el mismo portal solo cambia cómo se revisa: manual ↔ automática (solo Rama Judicial)', async () => {
  const p = await procesoEnLista();
  const r = await cambiarRevision(p.idRadicado, { organismo: RAMA, modalidad: 'automatica' }, abogadoId);
  expect(r.id_radicado_publico).toBe(p.idRadicado);
  expect((await enLista()).find((x) => x.id === p.idRadicado).modalidad).toBe('automatica');

  // al pasar a otra página, la revisión automática no existe: queda manual
  const aSiugj = await cambiarRevision(p.idRadicado, { organismo: SIUGJ }, abogadoId);
  expect((await enLista()).find((x) => x.id === aSiugj.id_radicado_publico)).toMatchObject({ organismo: SIUGJ, modalidad: 'manual' });
});

test('rechaza: automática fuera de Rama Judicial, portal inventado y procesos que no están en la lista', async () => {
  const p = await procesoEnLista();
  await expect(cambiarRevision(p.idRadicado, { organismo: FISCALIA, modalidad: 'automatica' }, abogadoId)).rejects.toMatchObject({ status: 400 });
  await expect(cambiarRevision(p.idRadicado, { organismo: 'Una página cualquiera' }, abogadoId)).rejects.toMatchObject({ status: 400 });
  await expect(cambiarRevision(999999, { organismo: FISCALIA }, abogadoId)).rejects.toMatchObject({ status: 404 });

  // ya retirado de la lista: no se puede "cambiar" algo que no se está revisando
  await db.query(`UPDATE seguimiento_diario SET hasta = (now() AT TIME ZONE 'America/Bogota')::date WHERE id_radicado_publico = $1`, [p.idRadicado]);
  await expect(cambiarRevision(p.idRadicado, { organismo: FISCALIA }, abogadoId)).rejects.toMatchObject({ status: 400 });
});

test('la automática exige el radicado del juzgado en el expediente', async () => {
  const p = await procesoEnLista({ conDespacho: false });
  await expect(cambiarRevision(p.idRadicado, { organismo: RAMA, modalidad: 'automatica' }, abogadoId)).rejects.toMatchObject({ status: 400 });
});

// Un mismo radicado puede revisarse en varias páginas a la vez (p. ej. SIUGJ a mano y Rama Judicial automática):
// cada página es una fila propia de la lista, con su propia revisión diaria.
test('el mismo radicado se puede revisar en dos páginas a la vez, cada una con su modalidad', async () => {
  const { agregar } = require('../../src/repositories/seguimientoDiario');
  const { rows: [cli] } = await db.query(`INSERT INTO clientes (nombre) VALUES ('Cliente Dos Paginas') RETURNING id`);
  contador += 1;
  const radicado = `1100140030052039${String(contador).padStart(7, '0')}`;
  const { rows: [exp] } = await db.query(
    `INSERT INTO expediente (id_usuario, id_cliente, numero_de_expediente, id_tipo_proc_subtipo_proc_tipo_pre, numero_radicado_despacho)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`, [abogadoId, cli.id, `KOOP-2039-${contador}`, comboId, radicado]);

  await agregar({ id_expediente: exp.id, organismo: RAMA, modalidad: 'automatica' }, abogadoId);
  await agregar({ id_expediente: exp.id, organismo: SIUGJ, modalidad: 'manual' }, abogadoId);

  const filas = (await enLista()).filter((x) => x.numero === radicado);
  expect(filas.map((f) => `${f.organismo}|${f.modalidad}`).sort()).toEqual([`${RAMA}|automatica`, `${SIUGJ}|manual`]);
});
