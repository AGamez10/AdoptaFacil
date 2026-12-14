import { portalSlugCandidates, portalSlugFromName } from './initial-portal-slug';

describe('initial portal slug (publicar sin esperar)', () => {
  it('turns the organization name into a clean address', () => {
    expect(portalSlugFromName('Fundación Huellas de Amor')).toBe('fundacion-huellas-de-amor');
    expect(portalSlugFromName('  Refugio ÑANDÚ & Cía. #2 ')).toBe('refugio-nandu-cia-2');
    expect(portalSlugFromName('¡¡¡')).toBe('');
  });

  it('never ends in a hyphen and stays within 63 characters', () => {
    const slug = portalSlugFromName(`${'a'.repeat(62)} b`);
    expect(slug.length).toBeLessThanOrEqual(63);
    expect(slug).not.toMatch(/-$/);
  });

  it('tries the clean name first, then the name with a short tail', () => {
    let n = 0;
    const candidates = portalSlugCandidates('Patitas', () => `00000${n++}`);
    expect(candidates).toEqual([
      'patitas',
      'patitas-000000',
      'patitas-000001',
      'patitas-000002',
      'patitas-000003',
    ]);
    expect(portalSlugCandidates('!!!', () => 'abcdef')[0]).toBe('organizacion');
    for (const c of portalSlugCandidates('x'.repeat(80))) expect(c.length).toBeLessThanOrEqual(63);
  });
});
