import { screen } from '@testing-library/react';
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
  it('confirms the emailed token once', async () => {
    const fetchMock = stubFetch(() => ({ status: 204 }));
    renderShell({
      route: '/verificar-correo?token=abc',
      session: { initialStatus: 'unauthenticated' },
    });
    expect(await screen.findByText(/tu correo quedó confirmado/i)).toBeInTheDocument();
    const confirms = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/auth/email-verification/confirm'),
    );
    expect(confirms).toHaveLength(1);
    expect(JSON.parse(String(confirms[0][1]?.body))).toEqual({ token: 'abc' });
  });

  it('shows a generic error for a bad or used link', async () => {
    stubFetch(() => ({ status: 400, body: { message: 'Invalid' } }));
    renderShell({
      route: '/verificar-correo?token=used',
      session: { initialStatus: 'unauthenticated' },
    });
    expect(await screen.findByText(/el enlace no es válido o expiró/i)).toBeInTheDocument();
  });

  it('without a token and without a session, asks to sign in', () => {
    stubFetch(() => ({ status: 200, body: {} }));
    renderShell({ route: '/verificar-correo', session: { initialStatus: 'unauthenticated' } });
    expect(screen.getByRole('link', { name: 'Inicia sesión' })).toBeInTheDocument();
  });
});
