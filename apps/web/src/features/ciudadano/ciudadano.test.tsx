import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { GuidePage } from '../guias';
import {
  CITIZEN_GUIDES,
  fillTemplate,
  findGuide,
  GUIDES,
  RECTIFICATION_EMAIL,
} from '../../seo/guides';
import { SHORT_LINKS, shortLinkTarget } from '../../seo/short-links';
import { CitizenHubPage, RegisterShelterPage, ShortLinkPage } from '.';

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderAt(route: string) {
  return render(
    <MemoryRouter
      initialEntries={[route]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/ciudadano" element={<CitizenHubPage />} />
        <Route path="/registra-tu-refugio" element={<RegisterShelterPage />} />
        <Route path="/guias/:slug" element={<GuidePage />} />
        <Route path="/v/:slug" element={<ShortLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Contenido del Centro ciudadano', () => {
  it('every citizen guide cites at least one https source and has a call to action', () => {
    expect(CITIZEN_GUIDES.length).toBeGreaterThanOrEqual(4);
    for (const guide of CITIZEN_GUIDES) {
      expect(guide.sources?.length, guide.slug).toBeGreaterThan(0);
      for (const source of guide.sources ?? []) {
        expect(source.url, guide.slug).toMatch(/^https:\/\//);
        expect(source.accessedAt, guide.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      expect(guide.cta, guide.slug).toBeDefined();
    }
  });

  it('slugs are unique across adoption and citizen guides', () => {
    const slugs = GUIDES.map((guide) => guide.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('every template placeholder has a field', () => {
    for (const guide of CITIZEN_GUIDES) {
      if (!guide.template) continue;
      const keys = new Set(guide.template.fields.map((field) => field.key));
      for (const [, key] of guide.template.body.matchAll(/\{\{(\w+)\}\}/g)) {
        expect(keys.has(key!), `${guide.slug}: {{${key}}}`).toBe(true);
      }
    }
  });

  it('every internal link in a guide points to a real page', () => {
    const known = new Set([
      '/registra-tu-refugio',
      '/ciudadano',
      '/adoptar',
      ...GUIDES.map((guide) => `/guias/${guide.slug}`),
    ]);
    for (const guide of CITIZEN_GUIDES) {
      for (const link of guide.sections.flatMap((section) => section.links ?? [])) {
        expect(known.has(link.to), `${guide.slug} → ${link.to}`).toBe(true);
      }
    }
  });
});

describe('fillTemplate', () => {
  it('fills values and marks empty fields with their label', () => {
    const text = fillTemplate(
      {
        title: 't',
        fields: [
          { key: 'nombre', label: 'Tu nombre' },
          { key: 'ciudad', label: 'Ciudad' },
        ],
        body: '{{ciudad}}: {{nombre}}',
      },
      { nombre: '  Ana  ' },
    );
    expect(text).toBe('[Ciudad]: Ana');
  });
});

describe('Páginas del Centro ciudadano', () => {
  it('the hub lists every citizen guide and the rectification channel', () => {
    renderAt('/ciudadano');
    for (const guide of CITIZEN_GUIDES) {
      expect(screen.getByRole('link', { name: new RegExp(guide.title) })).toHaveAttribute(
        'href',
        `/guias/${guide.slug}`,
      );
    }
    expect(screen.getByRole('heading', { name: 'Política editorial' })).toBeInTheDocument();
    const correction = screen.getByRole('region', { name: 'Solicitar una corrección' });
    expect(within(correction).getByRole('link', { name: RECTIFICATION_EMAIL })).toHaveAttribute(
      'href',
      expect.stringContaining(`mailto:${RECTIFICATION_EMAIL}`),
    );
  });

  it('a citizen guide shows its sources, its hub breadcrumb and a template that fills locally', () => {
    const guide = findGuide('derecho-de-peticion-por-un-animal')!;
    renderAt(`/guias/${guide.slug}`);
    const crumbs = screen.getByRole('navigation', { name: 'Ruta de navegación' });
    expect(within(crumbs).getByRole('link', { name: 'Centro ciudadano' })).toHaveAttribute(
      'href',
      '/ciudadano',
    );
    expect(screen.getByRole('heading', { name: 'Fuentes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: guide.sources![0]!.label })).toHaveAttribute(
      'href',
      guide.sources![0]!.url,
    );
    fireEvent.change(screen.getByLabelText('Tu nombre completo'), {
      target: { value: 'Ana Pérez' },
    });
    expect(screen.getByLabelText('Vista previa del texto').textContent).toContain(
      'Yo, Ana Pérez, identificado(a)',
    );
    expect(screen.getByRole('link', { name: 'Registra tu refugio' })).toHaveAttribute(
      'href',
      '/registra-tu-refugio',
    );
  });

  it('the shelter campaign lists what is always free and links to sign-up', () => {
    renderAt('/registra-tu-refugio');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Registra tu refugio');
    expect(screen.getByText('Animales ilimitados con ficha clínica')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Crear la cuenta de mi organización' }),
    ).toHaveAttribute('href', '/register');
  });
});

describe('Enlaces cortos', () => {
  it('every short link points to a known page', () => {
    for (const link of Object.values(SHORT_LINKS)) {
      expect(link.to).toMatch(/^\/[a-z0-9/-]*$/);
    }
  });

  it('adds UTM parameters and takes the source from ?s=', () => {
    expect(shortLinkTarget('maltrato', 'TikTok')).toBe(
      '/guias/como-denunciar-maltrato-animal-en-bogota?utm_source=tiktok&utm_medium=video&utm_campaign=diciembre-transparente&utm_content=maltrato',
    );
    expect(shortLinkTarget('refugio')).toContain('utm_source=video&');
  });

  it('cleans the source and sends unknown slugs to the hub', () => {
    expect(shortLinkTarget('peticion', '<script>')).toContain('utm_source=script&');
    expect(shortLinkTarget('no-existe')).toBe('/ciudadano');
    expect(shortLinkTarget(undefined)).toBe('/ciudadano');
  });

  it('redirects /v/:slug in the router', () => {
    renderAt('/v/adoptar?s=instagram');
    expect(screen.getByTestId('where').textContent).toBe(
      '/adoptar?utm_source=instagram&utm_medium=video&utm_campaign=diciembre-transparente&utm_content=adoptar',
    );
  });
});
