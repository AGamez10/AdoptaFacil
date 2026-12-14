import { describe, expect, it } from 'vitest';
import type { OrganizationDashboardSummary } from '@adoptafacil/contracts';
import { deriveFirstSteps } from './first-steps';

const EMPTY: OrganizationDashboardSummary = {
  animalsActive: 0,
  adoptionRequestsPending: 0,
  sponsorshipsActive: 0,
  documentsExpiringSoon: 0,
  documentsRejected: 0,
  donationsReceivedTotal: 0,
  formalizationLevel: 0,
  formalizationPercent: 0,
};

describe('deriveFirstSteps', () => {
  it('un refugio recién registrado tiene todo pendiente', () => {
    const steps = deriveFirstSteps({
      summary: EMPTY,
      profile: { logoUrl: undefined, description: '' },
      payments: 'pending',
      paymentsHref: '/organizacion?tab=pagos',
    });
    expect(steps.map((s) => s.key)).toEqual(['profile', 'animal', 'documents', 'payments']);
    expect(steps.every((s) => !s.done)).toBe(true);
  });

  it('marca cada paso con datos reales y omite cobros cuando no aplican', () => {
    const steps = deriveFirstSteps({
      summary: { ...EMPTY, animalsActive: 2, formalizationPercent: 25 },
      profile: { logoUrl: 'https://x/logo.png', aboutUs: 'Rescatamos desde 2015' },
      payments: null,
      paymentsHref: '/organizacion?tab=pagos',
    });
    expect(steps.map((s) => [s.key, s.done])).toEqual([
      ['profile', true],
      ['animal', true],
      ['documents', true],
    ]);
  });

  it('un logo sin descripción no cuenta como perfil completo', () => {
    const [profile] = deriveFirstSteps({
      summary: EMPTY,
      profile: { logoUrl: 'https://x/logo.png' },
      payments: null,
      paymentsHref: '',
    });
    expect(profile.done).toBe(false);
  });

  it('el portal sale primero: perfil y primer animal van antes que los documentos', () => {
    const steps = deriveFirstSteps({
      summary: EMPTY,
      profile: null,
      payments: null,
      paymentsHref: '',
    });
    expect(steps.findIndex((s) => s.key === 'animal')).toBeLessThan(
      steps.findIndex((s) => s.key === 'documents'),
    );
    expect(steps.find((s) => s.key === 'documents')?.description).toMatch(/donaciones/);
  });

  it('sin formalizar: la cédula de la persona responsable es un paso antes de conectar cobros', () => {
    const base = {
      summary: EMPTY,
      profile: null,
      payments: 'pending' as const,
      paymentsHref: '/organizacion?tab=pagos',
      responsibleIdHref: '/organizacion/documentos?subir=legal_representative_id',
    };
    const needed = deriveFirstSteps({ ...base, responsibleId: 'needed' });
    expect(needed.map((s) => s.key)).toEqual([
      'profile',
      'animal',
      'documents',
      'responsible_id',
      'payments',
    ]);
    const step = needed.find((s) => s.key === 'responsible_id');
    expect(step).toMatchObject({
      done: false,
      href: '/organizacion/documentos?subir=legal_representative_id',
    });
    expect(
      deriveFirstSteps({ ...base, responsibleId: 'approved' }).find(
        (s) => s.key === 'responsible_id',
      )?.done,
    ).toBe(true);
    // Persona jurídica: no hay paso de cédula.
    expect(deriveFirstSteps({ ...base, responsibleId: null }).map((s) => s.key)).not.toContain(
      'responsible_id',
    );
  });
});
