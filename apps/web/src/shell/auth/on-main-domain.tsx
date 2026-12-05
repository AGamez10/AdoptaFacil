import type { ReactNode } from 'react';
import { isCustomPortalHost } from '../../features/portals/model/subdomain';

/**
 * Auditoría run-7 R7-02: en el dominio propio de una organización
 * (www.turefugio.org) nunca se inicia sesión. La organización controla ese DNS:
 * si la sesión viviera ahí, al apuntarlo a otro servidor se llevaría la cookie
 * de refresco de cada persona que entró. Las pantallas de cuenta se abren en el
 * dominio de AdoptaFácil, con la misma ruta, consulta y fragmento (la
 * invitación lleva el token en el `#`). Caddy hace lo mismo en el servidor.
 */
export function accountUrlOnMainDomain(
  location: { hostname: string; pathname: string; search: string; hash: string },
  appDomain: string | undefined,
): string | null {
  if (!isCustomPortalHost(location.hostname, appDomain)) return null;
  const domain = (appDomain as string).trim().toLowerCase();
  return `https://${domain}${location.pathname}${location.search}${location.hash}`;
}

export function OnMainDomain({ children }: { children: ReactNode }) {
  const target =
    typeof window === 'undefined'
      ? null
      : accountUrlOnMainDomain(
          window.location,
          import.meta.env.VITE_APP_DOMAIN as string | undefined,
        );
  if (target) {
    window.location.replace(target);
    return null;
  }
  return <>{children}</>;
}
