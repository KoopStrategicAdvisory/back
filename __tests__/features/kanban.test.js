'use strict';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';

jest.mock('../../src/repositories', () => ({
  kanban: {
    findTableros:           jest.fn(),
    findTableroById:        jest.fn(),
    createTablero:          jest.fn(),
    updateTablero:          jest.fn(),
    softDeleteTablero:      jest.fn(),
    addUsuarioTablero:      jest.fn(),
    removeUsuarioTablero:   jest.fn(),
    findColumnas:           jest.fn(),
    createColumna:          jest.fn(),
    updateColumna:          jest.fn(),
    softDeleteColumna:      jest.fn(),
    addEstadoColumna:       jest.fn(),
    removeEstadoColumna:    jest.fn(),
    findPosicionesByColumna: jest.fn(),
    upsertPosicion:         jest.fn(),
    removePosicion:         jest.fn(),
    findColumnaById:        jest.fn(),
    tieneAccesoTablero:     jest.fn(),
    findTableroIdDePosicion: jest.fn(),
    findTableroIdDeEstadoColumna: jest.fn(),
    reordenarColumnas: jest.fn(),
    contarPosicionesActivas: jest.fn(),
  },
  tareas:      { findById: jest.fn() },
  expedientes: { findById: jest.fn() },
}));

const request = require('supertest');
const { makeApp, adminToken, lawyerToken, clientToken } = require('../helpers');
const repos = require('../../src/repositories');

const app = makeApp(require('../../src/features/kanban'));

const TABLERO = { id: 1, nombre: 'Sprint 1', id_creador: 1 };
const COLUMNA = { id: 10, nombre: 'En progreso', id_tablero: 1, orden: 1 };
const POSICION = { id: 100, id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea', id_entidad: 5 };

// Tablero 1: propietario = usuario 1 (admin de las pruebas). El abogado de las
// pruebas es el usuario 2: puede VER (publico/invitado) pero no modificar.
beforeEach(() => {
  repos.kanban.findTableroById.mockResolvedValue({ ...TABLERO, id_usuario_propietario: 1 });
  repos.kanban.findColumnaById.mockResolvedValue(COLUMNA);
  repos.kanban.tieneAccesoTablero.mockResolvedValue(true);
  repos.kanban.findTableroIdDePosicion.mockResolvedValue(1);
  repos.kanban.findTableroIdDeEstadoColumna.mockResolvedValue(1);
});

// ── Tableros ──────────────────────────────────────────────────────────────────

describe('GET /kanban/tableros', () => {
  it('returns 200 with list', async () => {
    repos.kanban.findTableros.mockResolvedValue([TABLERO]);

    const res = await request(app).get('/tableros').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/tableros');
    expect(res.status).toBe(401);
  });
});

describe('GET /kanban/tableros/:id', () => {
  it('returns 200 when found', async () => {
    repos.kanban.findTableroById.mockResolvedValue(TABLERO);

    const res = await request(app).get('/tableros/1').set('Authorization', adminToken());
    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe('Sprint 1');
  });

  it('returns 404 when not found', async () => {
    repos.kanban.findTableroById.mockResolvedValue(null);

    const res = await request(app).get('/tableros/99').set('Authorization', adminToken());
    expect(res.status).toBe(404);
  });
});

describe('POST /kanban/tableros', () => {
  it('returns 201 when created', async () => {
    repos.kanban.createTablero.mockResolvedValue(TABLERO);

    const res = await request(app)
      .post('/tableros')
      .set('Authorization', lawyerToken())
      .send({ nombre: 'Sprint 1' });

    expect(res.status).toBe(201);
    expect(repos.kanban.createTablero).toHaveBeenCalledTimes(1);
  });

  it('returns 400 when nombre missing', async () => {
    const res = await request(app)
      .post('/tableros')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(400);
  });
});

describe('PUT /kanban/tableros/:id', () => {
  it('returns 200 on update', async () => {
    repos.kanban.updateTablero.mockResolvedValue({ ...TABLERO, nombre: 'Sprint 2' });

    const res = await request(app)
      .put('/tableros/1')
      .set('Authorization', adminToken())
      .send({ nombre: 'Sprint 2' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.kanban.updateTablero.mockResolvedValue(null);

    const res = await request(app).put('/tableros/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });
});

describe('DELETE /kanban/tableros/:id', () => {
  it('returns 204 on success', async () => {
    repos.kanban.softDeleteTablero.mockResolvedValue({ id: 1 });

    const res = await request(app).delete('/tableros/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

describe('POST /kanban/tableros/:id/usuarios', () => {
  it('returns 201 when user added', async () => {
    repos.kanban.addUsuarioTablero.mockResolvedValue({ id_tablero: 1, id_usuario: 2 });

    const res = await request(app)
      .post('/tableros/1/usuarios')
      .set('Authorization', adminToken())
      .send({ id_usuario: 2 });

    expect(res.status).toBe(201);
    expect(repos.kanban.addUsuarioTablero).toHaveBeenCalledWith(1, 2, '1');
  });

  it('returns 400 when id_usuario missing', async () => {
    const res = await request(app)
      .post('/tableros/1/usuarios')
      .set('Authorization', adminToken())
      .send({});

    expect(res.status).toBe(400);
  });
});

describe('DELETE /kanban/tableros/:id/usuarios/:usuarioId', () => {
  it('returns 204 on success', async () => {
    repos.kanban.removeUsuarioTablero.mockResolvedValue({ id_tablero: 1, id_usuario: 2 });

    const res = await request(app)
      .delete('/tableros/1/usuarios/2')
      .set('Authorization', adminToken());

    expect(res.status).toBe(204);
  });
});

// ── Columnas ──────────────────────────────────────────────────────────────────

describe('GET /kanban/tableros/:id/columnas', () => {
  it('returns 200 with columns', async () => {
    repos.kanban.findColumnas.mockResolvedValue([COLUMNA]);

    const res = await request(app)
      .get('/tableros/1/columnas')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.kanban.findColumnas).toHaveBeenCalledWith(1, expect.anything());
  });
});

describe('POST /kanban/tableros/:id/columnas', () => {
  it('returns 201 when columna created', async () => {
    repos.kanban.createColumna.mockResolvedValue(COLUMNA);

    const res = await request(app)
      .post('/tableros/1/columnas')
      .set('Authorization', adminToken())
      .send({ nombre: 'En progreso', orden: 1 });

    expect(res.status).toBe(201);
    expect(repos.kanban.createColumna).toHaveBeenCalledWith(
      expect.objectContaining({ id_tablero: 1, nombre: 'En progreso' }),
      '1'
    );
  });

  it('returns 400 when nombre is missing (orden ahora es opcional: va al final)', async () => {
    const res = await request(app)
      .post('/tableros/1/columnas')
      .set('Authorization', adminToken())
      .send({ orden: 1 });

    expect(res.status).toBe(400);
  });

  it('returns 201 with a valid hex color and es_final', async () => {
    repos.kanban.createColumna.mockResolvedValue({ ...COLUMNA, color: '#00FFFF', es_final: true });

    const res = await request(app)
      .post('/tableros/1/columnas')
      .set('Authorization', adminToken())
      .send({ nombre: 'Tareas realizadas', color: '#00FFFF', es_final: true });

    expect(res.status).toBe(201);
    expect(repos.kanban.createColumna).toHaveBeenCalledWith(
      expect.objectContaining({ color: '#00FFFF', es_final: true }),
      '1'
    );
  });

  it('returns 400 with an invalid color (not a 6-digit hex)', async () => {
    const res = await request(app)
      .post('/tableros/1/columnas')
      .set('Authorization', adminToken())
      .send({ nombre: 'Columna rara', color: 'cyan' });

    expect(res.status).toBe(400);
  });
});

describe('PUT /kanban/columnas/:id', () => {
  it('returns 200 on update', async () => {
    repos.kanban.updateColumna.mockResolvedValue({ ...COLUMNA, nombre: 'Done' });

    const res = await request(app)
      .put('/columnas/10')
      .set('Authorization', adminToken())
      .send({ nombre: 'Done' });

    expect(res.status).toBe(200);
  });

  it('returns 404 when not found', async () => {
    repos.kanban.updateColumna.mockResolvedValue(null);

    const res = await request(app).put('/columnas/99').set('Authorization', adminToken()).send({});
    expect(res.status).toBe(404);
  });

  it('returns 400 with an invalid color on update', async () => {
    const res = await request(app)
      .put('/columnas/10')
      .set('Authorization', adminToken())
      .send({ color: 'no-es-un-hex' });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /kanban/columnas/:id', () => {
  it('returns 204 on success', async () => {
    repos.kanban.softDeleteColumna.mockResolvedValue({ id: 10 });

    const res = await request(app).delete('/columnas/10').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Posiciones ────────────────────────────────────────────────────────────────

describe('GET /kanban/columnas/:id/posiciones', () => {
  it('returns 200 with positions', async () => {
    repos.kanban.findPosicionesByColumna.mockResolvedValue([POSICION]);

    const res = await request(app)
      .get('/columnas/10/posiciones')
      .set('Authorization', adminToken());

    expect(res.status).toBe(200);
    expect(repos.kanban.findPosicionesByColumna).toHaveBeenCalledWith(10, expect.anything());
  });
});

describe('POST /kanban/posiciones', () => {
  it('returns 200 when upserted', async () => {
    repos.kanban.upsertPosicion.mockResolvedValue(POSICION);

    const res = await request(app)
      .post('/posiciones')
      .set('Authorization', adminToken())
      .send({ id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea' });

    expect(res.status).toBe(200);
  });

  it('returns 400 when required fields missing', async () => {
    const res = await request(app)
      .post('/posiciones')
      .set('Authorization', adminToken())
      .send({ id_tablero: 1 });

    expect(res.status).toBe(400);
  });
});

describe('DELETE /kanban/posiciones/:id', () => {
  it('returns 204 on success', async () => {
    repos.kanban.removePosicion.mockResolvedValue({ id: 100 });

    const res = await request(app).delete('/posiciones/100').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });
});

// ── Quien puede tocar que ─────────────────────────────────────────────────────

describe('Kanban: un cliente del portal no entra', () => {
  it.each([['get', '/tableros'], ['get', '/tableros/1'], ['delete', '/tableros/1'], ['put', '/tableros/1']])(
    '%s %s → 403', async (metodo, ruta) => {
      const res = await request(app)[metodo](ruta).set('Authorization', clientToken({ id_cliente: 7 }));
      expect(res.status).toBe(403);
      expect(repos.kanban.softDeleteTablero).not.toHaveBeenCalled();
      expect(repos.kanban.updateTablero).not.toHaveBeenCalled();
    },
  );
});

describe('Kanban: solo el propietario cambia la estructura del tablero', () => {
  const abogadoNoDueno = () => lawyerToken(); // sub '2'; el dueno es el 1

  it('otro abogado con acceso NO puede eliminar el tablero → 403', async () => {
    const res = await request(app).delete('/tableros/1').set('Authorization', abogadoNoDueno());
    expect(res.status).toBe(403);
    expect(repos.kanban.softDeleteTablero).not.toHaveBeenCalled();
  });

  it('otro abogado con acceso NO puede renombrarlo → 403', async () => {
    const res = await request(app).put('/tableros/1').set('Authorization', abogadoNoDueno()).send({ nombre: 'x' });
    expect(res.status).toBe(403);
    expect(repos.kanban.updateTablero).not.toHaveBeenCalled();
  });

  it('un abogado SIN acceso ni lo ve: 404', async () => {
    repos.kanban.tieneAccesoTablero.mockResolvedValue(false);
    const res = await request(app).delete('/tableros/1').set('Authorization', abogadoNoDueno());
    expect(res.status).toBe(404);
    expect(repos.kanban.softDeleteTablero).not.toHaveBeenCalled();
  });

  it('el propietario sí puede eliminarlo', async () => {
    repos.kanban.findTableroById.mockResolvedValue({ ...TABLERO, id_usuario_propietario: 2 });
    repos.kanban.softDeleteTablero.mockResolvedValue({ id: 1 });
    const res = await request(app).delete('/tableros/1').set('Authorization', abogadoNoDueno());
    expect(res.status).toBe(204);
  });

  it('no propietario: no puede borrar ni editar una columna, ni invitar gente', async () => {
    const t = abogadoNoDueno();
    expect((await request(app).delete('/columnas/10').set('Authorization', t)).status).toBe(403);
    expect((await request(app).put('/columnas/10').set('Authorization', t).send({ nombre: 'x' })).status).toBe(403);
    expect((await request(app).post('/tableros/1/usuarios').set('Authorization', t).send({ id_usuario: 5 })).status).toBe(403);
    expect((await request(app).delete('/tableros/1/usuarios/5').set('Authorization', t)).status).toBe(403);
    expect((await request(app).post('/tableros/1/columnas').set('Authorization', t).send({ nombre: 'x', orden: 9 })).status).toBe(403);
    expect(repos.kanban.softDeleteColumna).not.toHaveBeenCalled();
    expect(repos.kanban.updateColumna).not.toHaveBeenCalled();
    expect(repos.kanban.addUsuarioTablero).not.toHaveBeenCalled();
    expect(repos.kanban.createColumna).not.toHaveBeenCalled();
  });

  it('una columna inexistente → 404', async () => {
    repos.kanban.findColumnaById.mockResolvedValue(null);
    const res = await request(app).delete('/columnas/999').set('Authorization', abogadoNoDueno());
    expect(res.status).toBe(404);
  });
});

describe('Kanban: mover tarjetas exige acceso al tablero', () => {
  it('un abogado con acceso mueve tarjetas de su tarea', async () => {
    repos.kanban.upsertPosicion.mockResolvedValue(POSICION);
    repos.tareas.findById.mockResolvedValue({ id: 5, id_expediente: 3 });
    repos.expedientes.findById.mockResolvedValue({ id: 3, id_usuario: 2 });
    const res = await request(app).post('/posiciones').set('Authorization', lawyerToken())
      .send({ id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea', id_tarea: 5 });
    expect(res.status).toBe(200);
  });

  it('sin acceso al tablero → 404 y no se mueve nada', async () => {
    repos.kanban.tieneAccesoTablero.mockResolvedValue(false);
    const res = await request(app).post('/posiciones').set('Authorization', lawyerToken())
      .send({ id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea' });
    expect(res.status).toBe(404);
    expect(repos.kanban.upsertPosicion).not.toHaveBeenCalled();
  });

  it('una columna que no es del tablero indicado → 404', async () => {
    repos.kanban.findColumnaById.mockResolvedValue({ ...COLUMNA, id_tablero: 77 });
    const res = await request(app).post('/posiciones').set('Authorization', lawyerToken())
      .send({ id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea' });
    expect(res.status).toBe(404);
    expect(repos.kanban.upsertPosicion).not.toHaveBeenCalled();
  });

  it('una tarea de expediente ajeno no se puede colgar del tablero → 404', async () => {
    repos.tareas.findById.mockResolvedValue({ id: 5, id_expediente: 4 });
    repos.expedientes.findById.mockResolvedValue({ id: 4, id_usuario: 99 });
    const res = await request(app).post('/posiciones').set('Authorization', lawyerToken())
      .send({ id_tablero: 1, id_columna: 10, tipo_entidad: 'tarea', id_tarea: 5 });
    expect(res.status).toBe(404);
    expect(repos.kanban.upsertPosicion).not.toHaveBeenCalled();
  });

  it('quitar una tarjeta de un tablero sin acceso → 404', async () => {
    repos.kanban.tieneAccesoTablero.mockResolvedValue(false);
    const res = await request(app).delete('/posiciones/100').set('Authorization', lawyerToken());
    expect(res.status).toBe(404);
    expect(repos.kanban.removePosicion).not.toHaveBeenCalled();
  });
});

// ── Gestionar tableros y columnas (eliminar, renombrar, ordenar) ─────────────

describe('Kanban: eliminar y renombrar tableros', () => {
  it('el propietario elimina un tablero de equipo', async () => {
    repos.kanban.findTableroById.mockResolvedValue({ ...TABLERO, id_usuario_propietario: 1, tipo_ambito: 'firma' });
    repos.kanban.softDeleteTablero.mockResolvedValue({ id: 1 });
    const res = await request(app).delete('/tableros/1').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });

  it('el tablero personal "Mis tareas" no se puede eliminar → 409 (se volvería a crear solo)', async () => {
    repos.kanban.findTableroById.mockResolvedValue({ ...TABLERO, id_usuario_propietario: 1, tipo_ambito: 'personal' });
    const res = await request(app).delete('/tableros/1').set('Authorization', adminToken());
    expect(res.status).toBe(409);
    expect(repos.kanban.softDeleteTablero).not.toHaveBeenCalled();
  });

  it('renombrar con nombre vacío → 400', async () => {
    const res = await request(app).put('/tableros/1').set('Authorization', adminToken()).send({ nombre: '  ' });
    expect(res.status).toBe(400);
    expect(repos.kanban.updateTablero).not.toHaveBeenCalled();
  });

  it('renombrar y cambiar la descripción', async () => {
    repos.kanban.updateTablero.mockResolvedValue({ ...TABLERO, nombre: 'Nuevo nombre' });
    const res = await request(app).put('/tableros/1').set('Authorization', adminToken()).send({ nombre: 'Nuevo nombre', descripcion: 'x' });
    expect(res.status).toBe(200);
  });
});

describe('Kanban: columnas', () => {
  it('una columna con tarjetas no se elimina → 409 con el número de tarjetas', async () => {
    repos.kanban.contarPosicionesActivas.mockResolvedValue(3);
    const res = await request(app).delete('/columnas/10').set('Authorization', adminToken());
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/3 tarjetas/);
    expect(repos.kanban.softDeleteColumna).not.toHaveBeenCalled();
  });

  it('una columna vacía sí se elimina', async () => {
    repos.kanban.contarPosicionesActivas.mockResolvedValue(0);
    repos.kanban.softDeleteColumna.mockResolvedValue({ id: 10 });
    const res = await request(app).delete('/columnas/10').set('Authorization', adminToken());
    expect(res.status).toBe(204);
  });

  it('crear una columna sin indicar el orden es válido (va al final)', async () => {
    repos.kanban.createColumna.mockResolvedValue({ id: 11, orden: 4 });
    const res = await request(app).post('/tableros/1/columnas').set('Authorization', adminToken()).send({ nombre: 'Revisar con cliente' });
    expect(res.status).toBe(201);
    expect(repos.kanban.createColumna.mock.calls[0][0].orden).toBeUndefined();
  });

  it('el límite de tarjetas debe ser un entero >= 1', async () => {
    for (const wip of [0, -2, 'abc']) {
      const crear = await request(app).post('/tableros/1/columnas').set('Authorization', adminToken()).send({ nombre: 'X', wip_limit: wip });
      const editar = await request(app).put('/columnas/10').set('Authorization', adminToken()).send({ wip_limit: wip });
      expect(crear.status).toBe(400);
      expect(editar.status).toBe(400);
    }
    expect(repos.kanban.createColumna).not.toHaveBeenCalled();
  });

  it('se puede quitar el límite (null) y renombrar', async () => {
    repos.kanban.updateColumna.mockResolvedValue({ id: 10 });
    expect((await request(app).put('/columnas/10').set('Authorization', adminToken()).send({ wip_limit: null, nombre: 'En revisión' })).status).toBe(200);
  });

  it('un nombre de columna vacío → 400', async () => {
    expect((await request(app).put('/columnas/10').set('Authorization', adminToken()).send({ nombre: '' })).status).toBe(400);
  });

  it('reordenar: el propietario manda las columnas en su nuevo orden', async () => {
    repos.kanban.reordenarColumnas.mockResolvedValue([{ id: 11 }, { id: 10 }]);
    const res = await request(app).put('/tableros/1/columnas-orden').set('Authorization', adminToken()).send({ ids: [11, 10] });
    expect(res.status).toBe(200);
    expect(repos.kanban.reordenarColumnas).toHaveBeenCalledWith(1, [11, 10], '1');
  });

  it('reordenar con una lista que no corresponde a las columnas del tablero → 400', async () => {
    repos.kanban.reordenarColumnas.mockResolvedValue(null);
    const res = await request(app).put('/tableros/1/columnas-orden').set('Authorization', adminToken()).send({ ids: [99] });
    expect(res.status).toBe(400);
  });

  it('reordenar sin lista → 400; y otro abogado que no es el dueño → 403', async () => {
    expect((await request(app).put('/tableros/1/columnas-orden').set('Authorization', adminToken()).send({})).status).toBe(400);
    repos.kanban.findTableroById.mockResolvedValue({ ...TABLERO, id_usuario_propietario: 1 });
    const res = await request(app).put('/tableros/1/columnas-orden').set('Authorization', lawyerToken()).send({ ids: [10] });
    expect(res.status).toBe(403);
    expect(repos.kanban.reordenarColumnas).not.toHaveBeenCalled();
  });
});
