import { RESERVED_SUBDOMAINS, updateOrgProfileSchema } from './org.schemas';

describe('updateOrgProfileSchema subdomain (run-7 R7-06)', () => {
  it('refuses the names AdoptaFácil reserves, in any case', () => {
    for (const subdomain of ['soporte', 'Seguridad', 'pagos', 'login', 'www', 'api']) {
      expect(updateOrgProfileSchema.safeParse({ subdomain }).success).toBe(false);
    }
    expect(RESERVED_SUBDOMAINS.has('soporte')).toBe(true);
  });

  it("accepts an organization's own name", () => {
    const parsed = updateOrgProfileSchema.safeParse({ subdomain: 'refugio-luna' });
    expect(parsed.success).toBe(true);
  });
});
