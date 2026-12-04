import { assertStrongJwtSecret, loadAuthConfig } from './auth.config';

describe('JWT_SECRET strength (run-final, deploy hardening)', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('production refuses a short, repetitive or development secret', () => {
    for (const weak of [
      'x',
      'a'.repeat(64),
      'dev-only-insecure-jwt-secret-change-me',
      '0123456789abcdef',
    ]) {
      expect(() => assertStrongJwtSecret(weak)).toThrow(/too weak/);
    }
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'corto';
    expect(() => loadAuthConfig()).toThrow(/too weak/);
  });

  it('production accepts a random 32-byte hex secret; development keeps its fallback', () => {
    const strong = '9f2c4e7a1b3d5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8';
    expect(() => assertStrongJwtSecret(strong)).not.toThrow();
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = strong;
    expect(loadAuthConfig().jwtSecret).toBe(strong);
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;
    expect(loadAuthConfig().jwtSecret).toBeTruthy();
  });
});
