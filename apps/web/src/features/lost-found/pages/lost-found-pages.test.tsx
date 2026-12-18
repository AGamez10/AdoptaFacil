import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSED_CAPABILITIES,
  LostFoundKind,
  LostFoundStatus,
  Role,
  type LostFoundReportPublic,
} from '@adoptafacil/contracts';
import { OPEN_CAPABILITIES, renderShell } from '../../../test-utils';
import { toReportPayload, type PublishForm } from './publish-lost-found-page';

function report(id: string, over: Partial<LostFoundReportPublic> = {}): LostFoundReportPublic {
  return {
    id,
    kind: LostFoundKind.Lost,
    species: 'dog',
    petName: 'Tobby',
    description: 'Criollo café con collar rojo.',
    department: 'Antioquia',
    city: 'Medellín',
    neighborhood: 'Laureles',
    happenedOn: '2026-12-07',
    photos: [],
    status: LostFoundStatus.Active,
    publisher: { type: 'person', name: 'Camila' },
    createdAt: '2026-12-07T05:00:00.000Z',
    expiresAt: '2027-01-06T05:00:00.000Z',
    ...over,
  };
}

const personSession = {
  session: {
    initialStatus: 'authenticated' as const,
    initialUser: {
      id: 'user-1',
      name: 'Andrés Gómez',
      email: 'andres@test.local',
      roles: [] as Role[],
      organizationId: 'org-p',
      accountType: 'person' as const,
    },
  },
};

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const body = handler(String(input), init);
    return Promise.resolve({
      ok: body !== null,
      status: body === null ? 404 : 200,
      headers: { get: () => null },
      json: async () => body,
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LostFoundPage — /perdidos', () => {
  it('lists lost reports without a session and switches to found, species and city', async () => {
    const fetchMock = stubFetch(() => ({
      items: [report('r1'), report('r2', { petName: undefined, species: 'cat' })],
      total: 2,
      limit: 24,
      offset: 0,
    }));
    renderShell({ route: '/perdidos' });

    expect(await screen.findAllByTestId('lost-found-card')).toHaveLength(2);
    expect(screen.getByText('2 avisos')).toBeInTheDocument();
    expect(screen.getByText('Tobby · Perro perdido')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toContain('kind=lost');

    fireEvent.click(screen.getByRole('button', { name: 'Encontrados' }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('kind=found'));
    fireEvent.click(screen.getByRole('button', { name: 'Gato' }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('species=cat'));
    fireEvent.change(screen.getByLabelText('Ciudad'), { target: { value: 'Cali' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('city=Cali'));
    fireEvent.click(screen.getByRole('button', { name: 'Volvieron a casa' }));
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('reunited=true'),
    );
  });

  it('invites foundations to register', async () => {
    stubFetch(() => ({ items: [], total: 0, limit: 24, offset: 0 }));
    renderShell({ route: '/perdidos' });
    expect(
      await screen.findByRole('link', { name: 'Registrar mi organización gratis' }),
    ).toHaveAttribute('href', '/register');
  });

  it('is not found when the module is off', async () => {
    stubFetch(() => ({ items: [], total: 0, limit: 24, offset: 0 }));
    renderShell({ route: '/perdidos', capabilities: CLOSED_CAPABILITIES });
    expect(
      await screen.findByText(/página no encontrada|no (existe|encontramos)/i),
    ).toBeInTheDocument();
    expect(OPEN_CAPABILITIES.features.lostFound).toBe(true);
  });
});

describe('LostFoundDetailPage — /perdidos/:id', () => {
  it('a visitor sees the report and the anti-scam notice, but must sign in for the phone', async () => {
    const fetchMock = stubFetch(() => report('r1'));
    renderShell({ route: '/perdidos/r1' });

    expect(await screen.findByTestId('lost-found-detail')).toBeInTheDocument();
    expect(screen.getByTestId('anti-scam-notice')).toHaveTextContent('línea 165');
    expect(screen.getByRole('link', { name: 'Ingresa para ver el contacto' })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/contact'))).toBe(false);
    expect(screen.getByRole('link', { name: 'Compartir por WhatsApp' })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/?text='),
    );
  });

  it('a signed-in person reveals the contact on demand', async () => {
    const fetchMock = stubFetch((url) =>
      url.includes('/contact')
        ? { contactName: 'Camila', contactPhone: '300 123 4567' }
        : report('r1'),
    );
    renderShell({ route: '/perdidos/r1', ...personSession });

    fireEvent.click(await screen.findByRole('button', { name: 'Ver contacto' }));
    expect(await screen.findByTestId('lost-found-contact')).toHaveTextContent('Camila');
    expect(screen.getByRole('link', { name: 'Escribir por WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/573001234567',
    );
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/lost-found/r1/contact')),
    ).toBe(true);
  });

  it('a reunited report shows the happy ending and no contact box', async () => {
    stubFetch(() => report('r1', { status: LostFoundStatus.Reunited }));
    renderShell({ route: '/perdidos/r1', ...personSession });
    expect(await screen.findByText('¡Este animal ya está en casa!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver contacto' })).not.toBeInTheDocument();
  });

  it('an expired or closed report says it is no longer published', async () => {
    stubFetch(() => null);
    renderShell({ route: '/perdidos/r9' });
    expect(await screen.findByText('Este aviso ya no está publicado')).toBeInTheDocument();
  });
});

describe('toReportPayload', () => {
  const form: PublishForm = {
    kind: LostFoundKind.Found,
    species: 'cat',
    petName: '  ',
    description: '  Gata blanca con un ojo azul.  ',
    privateDetail: '',
    department: 'Valle del Cauca',
    city: ' Cali ',
    neighborhood: ' San Fernando ',
    happenedOn: '2026-12-08',
    contactName: ' Ana ',
    contactPhone: ' 300 123 4567 ',
    consent: true,
  };

  it('trims, drops empty optional fields and never sends a reward or status', () => {
    const payload = toReportPayload(form, [{ storageRef: 'public/o/1-a.jpg', url: 'x' }]);
    expect(payload).toEqual({
      kind: 'found',
      species: 'cat',
      description: 'Gata blanca con un ojo azul.',
      department: 'Valle del Cauca',
      city: 'Cali',
      neighborhood: 'San Fernando',
      happenedOn: '2026-12-08',
      photoRefs: ['public/o/1-a.jpg'],
      contactName: 'Ana',
      contactPhone: '300 123 4567',
      consent: true,
    });
  });
});
