import { screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@adoptafacil/contracts';
import { renderShell } from '../../../test-utils';

/**
 * `/organizacion/documentos` (M01, S-10 — FSD v3.5 Sección A). Cubre lo que
 * el FSD exige y que antes de S-10 estaba roto o ausente:
 * (a) "% completado" real, derivado por el backend (nunca inventado aquí);
 * (b) el CTA "Siguiente paso" que apunta al documento concreto que falta;
 * (c) la distinción visual/textual OBSERVADO (corregible) vs RECHAZADO
 *     (empezar de nuevo) — antes de este PR compartían el mismo estilo.
 */
function sessionWith(roles: Role[]) {
  return {
    session: {
      initialStatus: 'authenticated' as const,
      initialUser: {
        id: 'owner-1',
        name: 'Dueña',
        email: 'duena@patitas.org',
        roles,
        organizationId: 'org-1',
        accountType: 'organization' as const,
      },
    },
  };
}

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const body = handler(String(input), init);
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => body,
      });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OrgDocumentsPage (M01, S-10: FSD v3.5 Sección A)', () => {
  it('shows 0% completado and the upload-first hint with no documents yet', async () => {
    stubFetch((url) => {
      if (url.includes('/org/documents/verification')) {
        return { level: 0, criteria: [], percentComplete: 0 };
      }
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });

    expect(
      await screen.findByText('Sube tus documentos para iniciar la verificación. 0% completado.'),
    ).toBeInTheDocument();
  });

  it('shows the real percent and a "Siguiente paso" CTA for the next required document', async () => {
    stubFetch((url) => {
      if (url.includes('/org/documents/verification')) {
        return {
          level: 1,
          label: 'Básico',
          criteria: ['rut:approved'],
          nextLevel: 2,
          blockedBy: ['existence_representation_certificate'],
          percentComplete: 50,
        };
      }
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });

    expect(await screen.findByText('50% completado')).toBeInTheDocument();
    expect(
      screen.getByText('Siguiente paso: sube Certificado de existencia y representación legal'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Subir documento' }));
    expect(
      screen.getByRole('heading', {
        name: 'Subir Certificado de existencia y representación legal',
      }),
    ).toBeInTheDocument();
  });

  it('does NOT show a "Siguiente paso" CTA once fully verified (nothing blocking)', async () => {
    stubFetch((url) => {
      if (url.includes('/org/documents/verification')) {
        return { level: 2, label: 'Verificada', criteria: [], percentComplete: 100 };
      }
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });

    expect(await screen.findByText('100% completado')).toBeInTheDocument();
    expect(screen.queryByText(/Siguiente paso/)).not.toBeInTheDocument();
  });

  it('distinguishes OBSERVADO (corregible) de RECHAZADO (empezar de nuevo) — texto y acción distintos', async () => {
    const observed = {
      id: 'doc-observed',
      organizationId: 'org-1',
      type: 'rut',
      storageRef: 'private/org-1/rut-v1',
      version: 1,
      status: 'observed',
      reviewNote: 'La imagen está borrosa',
      createdAt: '2026-09-01T00:00:00.000Z',
    };
    const rejected = {
      id: 'doc-rejected',
      organizationId: 'org-1',
      type: 'existence_representation_certificate',
      storageRef: 'private/org-1/cert-v1',
      version: 1,
      status: 'rejected',
      reviewNote: 'Corresponde a otra organización',
      createdAt: '2026-09-01T00:00:00.000Z',
    };
    stubFetch((url) => {
      if (url.includes('/org/documents/verification')) {
        return { level: 0, criteria: [], percentComplete: 0 };
      }
      if (url.includes('/org/documents')) return [observed, rejected];
      return null;
    });
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });

    expect(
      await screen.findByText(/Necesita corrección: La imagen está borrosa/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Rechazado — no es válido para este requisito: Corresponde a otra organización/,
      ),
    ).toBeInTheDocument();

    // Distinct actions: "Subsanar" (edit the same thing) vs "Cargar documento
    // nuevo" (start over) — never the same generic "Actualizar" for both.
    expect(screen.getByRole('button', { name: 'Subsanar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cargar documento nuevo' })).toBeInTheDocument();
  });

  it('opens the upload for the document named in ?subir= (link from Formalización)', async () => {
    stubFetch((url) => {
      if (url.includes('/org/documents/verification')) return { level: 0, criteria: [] };
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos?subir=rut', ...sessionWith([Role.Owner]) });

    expect(await screen.findByRole('heading', { name: 'Subir RUT' })).toBeInTheDocument();
  });

  it('uploads file + type in one call and shows what the server could confirm', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    stubFetch((url, init) => {
      calls.push({ url, init });
      if (url.includes('/org/documents/file')) {
        return {
          document: { id: 'doc-1', type: 'rut', version: 1, status: 'pending' },
          check: { result: 'unreadable', message: 'Recibimos tu archivo, pero es una foto.' },
        };
      }
      if (url.includes('/org/documents/verification')) return { level: 0, criteria: [] };
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos?subir=rut', ...sessionWith([Role.Owner]) });
    await screen.findByRole('heading', { name: 'Subir RUT' });

    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'rut.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/Archivo/), { target: { files: [photo] } });
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));

    expect(await screen.findByText('Recibimos tu archivo, pero es una foto.')).toBeInTheDocument();
    const upload = calls.find((c) => c.url.includes('/org/documents/file'));
    expect(upload?.init?.method).toBe('POST');
    const body = upload?.init?.body as FormData;
    expect(body.get('type')).toBe('rut');
    expect((body.get('file') as File).name).toBe('rut.jpg');
    // Ya no se reserva primero ni se sube aparte a /storage/upload.
    expect(calls.some((c) => c.url.includes('/storage/upload'))).toBe(false);
  });

  it('keeps the dialog open and explains why when the file is not the chosen document', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/org/documents/file')) {
          return Promise.resolve({
            ok: false,
            status: 422,
            headers: { get: () => null },
            json: async () => ({
              statusCode: 422,
              error: 'document_kind_mismatch',
              message:
                'Este archivo no parece el RUT, así que no lo guardamos. Parece el certificado de Cámara de Comercio: súbelo en su propia tarjeta.',
            }),
          });
        }
        const body = url.includes('/verification') ? { level: 0, criteria: [] } : [];
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => body,
        });
      }),
    );
    renderShell({ route: '/organizacion/documentos?subir=rut', ...sessionWith([Role.Owner]) });
    await screen.findByRole('heading', { name: 'Subir RUT' });

    const pdf = new File(['%PDF-1.4'], 'camara.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Archivo/), { target: { files: [pdf] } });
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));

    expect(await screen.findByText(/no parece el RUT/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Subir RUT' })).toBeInTheDocument();
  });
  it('proposes NIT, razón social and domicilio read from the RUT and keeps the current country', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    stubFetch((url, init) => {
      calls.push({ url, init });
      if (url.includes('/org/documents/file')) {
        return {
          document: { id: 'doc-1', type: 'rut', version: 1, status: 'pending' },
          check: { result: 'match', message: 'Leímos tu archivo y sí es el RUT.' },
          prefill: {
            documentId: 'doc-1',
            readable: true,
            nit: '900123456-8',
            legalName: 'FUNDACION HUELLITAS DEL VALLE',
            location: { department: 'Valle del Cauca', city: 'Cali', address: 'CL 5 38 25' },
            details: [
              {
                key: 'legal_representative',
                label: 'Representante legal',
                value: 'PEREZ GOMEZ MARIA',
              },
            ],
          },
        };
      }
      if (url.includes('/org/profile') && init?.method !== 'PUT') {
        return { id: 'org-1', name: 'Huellitas', location: { country: 'Colombia' } };
      }
      if (url.includes('/org/documents/verification')) return { level: 0, criteria: [] };
      if (url.includes('/org/documents')) return [];
      return null;
    });
    renderShell({ route: '/organizacion/documentos?subir=rut', ...sessionWith([Role.Owner]) });
    await screen.findByRole('heading', { name: 'Subir RUT' });

    const pdf = new File(['%PDF-1.4'], 'rut.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Archivo/), { target: { files: [pdf] } });
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));

    expect(await screen.findByText('FUNDACION HUELLITAS DEL VALLE')).toBeInTheDocument();
    expect(screen.getByText('900123456-8')).toBeInTheDocument();
    expect(screen.getByText('CL 5 38 25')).toBeInTheDocument();
    expect(screen.getByText('Cali, Valle del Cauca')).toBeInTheDocument();
    expect(screen.getByText('PEREZ GOMEZ MARIA')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Usar en mi perfil' }));
    expect(await screen.findByText('Perfil actualizado')).toBeInTheDocument();
    const put = calls.find((c) => c.url.includes('/org/profile') && c.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      nit: '900123456-8',
      legalName: 'FUNDACION HUELLITAS DEL VALLE',
      location: {
        country: 'Colombia',
        department: 'Valle del Cauca',
        city: 'Cali',
        address: 'CL 5 38 25',
      },
    });
  });
});

describe('OrgDocumentsPage — cédula de la persona responsable (sin formalizar)', () => {
  function stubInformal(docs: unknown[]) {
    stubFetch((url) => {
      if (url.includes('/org/formalization')) return { state: 'informal', rteVigente: false };
      if (url.includes('/org/documents/verification')) {
        return {
          level: 0,
          criteria: [],
          nextLevel: 1,
          blockedBy: ['rut'],
          percentComplete: 0,
        };
      }
      if (url.includes('/org/documents')) return docs;
      return null;
    });
  }

  it('la nombra por lo que es, va primero y es el único "Siguiente paso", que abre la subida', async () => {
    stubInformal([]);
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });

    const step = await screen.findByTestId('responsible-id-step');
    expect(step).toHaveTextContent('Siguiente paso: sube la cédula de la persona responsable');
    expect(step).toHaveTextContent('no necesitas RUT ni Cámara de Comercio');
    expect(screen.queryByText(/Siguiente paso: sube RUT/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Cédula de la persona responsable').length).toBeGreaterThan(0);
    expect(screen.queryByText('Documento del representante legal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('responsible-id-upload'));
    expect(await screen.findByText('Subir Cédula de la persona responsable')).toBeInTheDocument();
  });

  it('en revisión: lo dice y no pide subirla otra vez; aprobada: el paso desaparece', async () => {
    stubInformal([
      {
        id: 'd1',
        organizationId: 'org-1',
        type: 'legal_representative_id',
        storageRef: 'x',
        version: 1,
        status: 'under_review',
        createdAt: '2026-12-13T00:00:00Z',
      },
    ]);
    const { unmount } = renderShell({
      route: '/organizacion/documentos',
      ...sessionWith([Role.Owner]),
    });
    const step = await screen.findByTestId('responsible-id-step');
    expect(step).toHaveTextContent('Estamos revisando la cédula de la persona responsable');
    expect(screen.queryByTestId('responsible-id-upload')).not.toBeInTheDocument();
    unmount();

    stubInformal([
      {
        id: 'd1',
        organizationId: 'org-1',
        type: 'legal_representative_id',
        storageRef: 'x',
        version: 1,
        status: 'approved',
        createdAt: '2026-12-13T00:00:00Z',
      },
    ]);
    renderShell({ route: '/organizacion/documentos', ...sessionWith([Role.Owner]) });
    expect(await screen.findByText('Siguiente paso: sube RUT')).toBeInTheDocument();
    expect(screen.queryByTestId('responsible-id-step')).not.toBeInTheDocument();
  });

  it('el enlace ?subir=legal_representative_id abre la subida directo', async () => {
    stubInformal([]);
    renderShell({
      route: '/organizacion/documentos?subir=legal_representative_id',
      ...sessionWith([Role.Owner]),
    });
    expect(await screen.findByText('Subir Cédula de la persona responsable')).toBeInTheDocument();
  });
});
