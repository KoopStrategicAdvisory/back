'use strict';
// Modo de pruebas de correo: EMAIL_REDIRIGIR_A manda todo a una sola dirección (Resend, sin dominio verificado,
// solo entrega a la cuenta dueña) y deja el destinatario real a la vista en una franja dentro del correo.
describe('sendEmail con EMAIL_REDIRIGIR_A', () => {
  let enviado;
  beforeEach(() => {
    jest.resetModules();
    process.env.RESEND_API_KEY = 'llave-de-prueba';
    enviado = null;
    global.fetch = jest.fn(async (url, init) => { enviado = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 'x' }) }; });
  });
  afterEach(() => { delete process.env.EMAIL_REDIRIGIR_A; delete process.env.RESEND_API_KEY; });

  test('sin la variable, el correo va a quien corresponde y con el asunto de siempre', async () => {
    const { sendEmail } = require('../../src/services/email');
    await sendEmail({ to: 'cliente@x.com', subject: 'Hola', html: '<p>x</p>' });
    expect(enviado).toMatchObject({ to: 'cliente@x.com', subject: 'Hola' });
  });

  test('con la variable, todo llega a esa dirección, el asunto queda limpio y una franja dentro del correo dice para quién era', async () => {
    process.env.EMAIL_REDIRIGIR_A = 'duenio@koop.test';
    const { sendEmail } = require('../../src/services/email');
    await sendEmail({ to: 'cliente@x.com', subject: 'Hola', html: '<p>x</p>' });
    expect(enviado).toMatchObject({ to: 'duenio@koop.test', subject: 'Hola' });
    expect(enviado.html).toContain('Modo de pruebas: este correo iba dirigido a <b>cliente@x.com</b>');
    expect(enviado.html.indexOf('Modo de pruebas')).toBeLessThan(enviado.html.indexOf('<p>x</p>'));
  });

  test('si el destinatario ya es esa dirección, el asunto no cambia', async () => {
    process.env.EMAIL_REDIRIGIR_A = 'duenio@koop.test';
    const { sendEmail } = require('../../src/services/email');
    await sendEmail({ to: 'DUENIO@koop.test', subject: 'Hola', html: '<p>x</p>' });
    expect(enviado).toMatchObject({ to: 'duenio@koop.test', subject: 'Hola' });
    expect(enviado.html).not.toContain('Modo de pruebas');
  });
});
