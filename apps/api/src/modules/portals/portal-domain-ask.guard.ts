import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { normalizeRoutePath } from '../../core/bots/public-api-throttler.guard';

/** Ruta que consulta Caddy antes de emitir un certificado bajo demanda. */
export const PORTAL_DOMAIN_ASK_PATH = '/public/portal-domains/ask';

export function isPortalDomainAskPath(path: string): boolean {
  return normalizeRoutePath(path) === PORTAL_DOMAIN_ASK_PATH;
}

/**
 * Run-final V4: el tope de `ask` se cuenta por DOMINIO consultado, no por IP.
 * Caddy pregunta siempre desde la misma IP (su contenedor), así que un tope por
 * IP era uno solo para todo el mundo: handshakes TLS con nombres al azar lo
 * agotaban y el dominio verificado de un refugio se quedaba sin certificado.
 */
@Injectable()
export class PortalDomainAskThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const query = (req.query ?? {}) as Record<string, unknown>;
    const domain = typeof query.domain === 'string' ? query.domain : '';
    return `ask-domain:${domain.trim().toLowerCase().replace(/\.$/, '').slice(0, 253)}`;
  }
}
