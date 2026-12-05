import { describe, expect, it } from 'vitest';
import { accountUrlOnMainDomain } from './on-main-domain';

const at = (hostname: string, pathname = '/login', search = '', hash = '') => ({
  hostname,
  pathname,
  search,
  hash,
});

describe('accountUrlOnMainDomain (run-7 R7-02)', () => {
  it("sends an account screen on an organization's own domain to AdoptaFácil", () => {
    expect(
      accountUrlOnMainDomain(
        at('www.turefugio.org', '/login', '?returnTo=%2F'),
        'dev.adoptafacil.org',
      ),
    ).toBe('https://dev.adoptafacil.org/login?returnTo=%2F');
    // The invitation token travels in the fragment and is kept.
    expect(
      accountUrlOnMainDomain(
        at('www.turefugio.org', '/invitacion', '', '#token=abc'),
        'dev.adoptafacil.org',
      ),
    ).toBe('https://dev.adoptafacil.org/invitacion#token=abc');
  });

  it('leaves AdoptaFácil, its portal subdomains and local hosts alone', () => {
    expect(accountUrlOnMainDomain(at('dev.adoptafacil.org'), 'dev.adoptafacil.org')).toBeNull();
    expect(
      accountUrlOnMainDomain(at('refugio.dev.adoptafacil.org'), 'dev.adoptafacil.org'),
    ).toBeNull();
    expect(accountUrlOnMainDomain(at('localhost'), 'dev.adoptafacil.org')).toBeNull();
    expect(accountUrlOnMainDomain(at('www.turefugio.org'), undefined)).toBeNull();
  });
});
