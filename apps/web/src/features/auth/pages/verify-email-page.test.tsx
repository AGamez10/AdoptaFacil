import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderShell } from '../../../test-utils';

function stubFetch(
  handler: (url: string, init?: RequestInit) => { status?: number; body?: unknown },
) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const { status = 200, body = null } = handler(String(input), init);
    return Promise.resolve({
      ok: status < 400,
      status,
      headers: { get: () => null },
      json: async () => body,
      text: async () => (body === null ? '' : JSON.stringify(body)),
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VerifyEmailPage (run-final M5)', () => {
  it('confirms the emailed token once, with the account session', async () => {
    const fetchMock = stubFetch(() => ({ status: 204 }));
    renderShell({
      route: '/verificar-correo?token=abc',
      session: { initialStatus: 'authenticated' },
    });
    // run-7: nothing is confirmed until the person checks the open account.
    const button = await screen.findByRole('button', { name: 'Sí, es mi cuenta: confirmar' });
    const confirmsOf = () =>
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith('/auth/email-verification/confirm'),
      );
    expect(confirmsOf()).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'No es mi cuenta: cerrar sesión' }),
    ).toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByText(/tu correo quedó confirmado/i)).toBeInTheDocument();
    const confirms = confirmsOf();
    expect(confirms).toHaveLength(1);
    expect(JSON.parse(String(confirms[0][1]?.body))).toEqual({ token: 'abc' });
  });

  it('shows a generic error for a bad or used link', async () => {
    stubFetch(() => ({ status: 400, body: { message: 'Invalid' } }));
    renderShell({
      route: '/verificar-correo?token=used',
      session: { initialStatus: 'authenticated' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es mi cuenta: confirmar' }));
    expect(await screen.findByText(/el enlace no es válido o expiró/i)).toBeInTheDocument();
  });

  it('run-5 H1: without a session the link confirms nothing and offers sign-in or recovery', () => {
    const fetchMock = stubFetch(() => ({ status: 204 }));
    renderShell({
      route: '/verificar-correo?token=abc',
      session: { initialStatus: 'unauthenticated' },
    });
    expect(screen.getByRole('link', { name: 'Iniciar sesión y confirmar' })).toHaveAttribute(
      'href',
      `/login?returnTo=${encodeURIComponent('/verificar-correo?token=abc')}`,
    );
    expect(
      screen.getByRole('link', { name: 'Recupérala con Olvidé mi contraseña' }),
    ).toHaveAttribute('href', '/forgot');
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith('/auth/email-verification/confirm'),
      ),
    ).toHaveLength(0);
  });

  it('without a token and without a session, asks to sign in', () => {
    stubFetch(() => ({ status: 200, body: {} }));
    renderShell({ route: '/verificar-correo', session: { initialStatus: 'unauthenticated' } });
    expect(screen.getByRole('link', { name: 'Inicia sesión' })).toBeInTheDocument();
  });
});
