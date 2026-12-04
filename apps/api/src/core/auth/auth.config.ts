/**
 * Auth configuration, read from the environment at DI time (never at import
 * time, so ConfigModule has already populated process.env). JWT_SECRET is
 * required in production and falls back to an obvious dev-only value otherwise
 * so local/CI boots without extra setup. Secrets are never logged.
 */
export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

export interface AuthConfig {
  jwtSecret: string;
  /** Access-token lifetime in seconds (default 15 min). */
  accessTtlSeconds: number;
  /** Refresh-token lifetime in seconds (default 7 days). */
  refreshTtlSeconds: number;
}

const DEV_SECRET = 'dev-only-insecure-jwt-secret-change-me';

/** At least 32 characters with some variety, e.g. `openssl rand -hex 32`. */
export const JWT_SECRET_MIN_LENGTH = 32;

export function assertStrongJwtSecret(secret: string): void {
  if (secret === DEV_SECRET || secret.length < JWT_SECRET_MIN_LENGTH || new Set(secret).size < 10) {
    throw new Error(
      `JWT_SECRET is too weak for production: use at least ${JWT_SECRET_MIN_LENGTH} random characters (openssl rand -hex 32).`,
    );
  }
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function loadAuthConfig(): AuthConfig {
  const isProd = process.env.NODE_ENV === 'production';
  const jwtSecret = process.env.JWT_SECRET ?? (isProd ? '' : DEV_SECRET);
  if (!jwtSecret) {
    throw new Error('JWT_SECRET must be set in production for the auth module to sign tokens.');
  }
  // Run-final (endurecimiento de despliegue): en producción la llave que firma
  // las sesiones debe ser larga y aleatoria. Antes se aceptaba cualquier
  // cadena no vacía (en local, incluso un solo carácter).
  if (isProd) assertStrongJwtSecret(jwtSecret);
  return {
    jwtSecret,
    accessTtlSeconds: positiveInt(process.env.JWT_ACCESS_TTL, 15 * 60),
    refreshTtlSeconds: positiveInt(process.env.JWT_REFRESH_TTL, 7 * 24 * 60 * 60),
  };
}
