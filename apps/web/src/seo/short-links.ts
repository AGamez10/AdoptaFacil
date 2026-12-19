/**
 * Enlaces cortos para decir en voz alta al final de un video:
 * adoptafacil.org/v/<slug>. Redirigen a la página con los parámetros UTM de la
 * campaña para medir qué video trae a quién. Agregar uno = una línea aquí.
 */
export interface ShortLink {
  to: string;
  campaign: string;
}

export const SHORT_LINKS: Record<string, ShortLink> = {
  ciudadano: { to: '/ciudadano', campaign: 'diciembre-transparente' },
  refugio: { to: '/registra-tu-refugio', campaign: 'registra-tu-refugio' },
  fundacion: {
    to: '/guias/como-registrar-una-fundacion-animalista-en-colombia',
    campaign: 'registra-tu-refugio',
  },
  maltrato: {
    to: '/guias/como-denunciar-maltrato-animal-en-bogota',
    campaign: 'diciembre-transparente',
  },
  peticion: { to: '/guias/derecho-de-peticion-por-un-animal', campaign: 'diciembre-transparente' },
  historia: {
    to: '/guias/como-pedir-la-historia-clinica-de-tu-mascota',
    campaign: 'diciembre-transparente',
  },
  adoptar: { to: '/adoptar', campaign: 'diciembre-transparente' },
};

/**
 * Destino con UTM. `utm_source` sale de `?s=` (p. ej. /v/maltrato?s=tiktok en la
 * descripción del video); dicho en voz alta queda como `video`.
 */
export function shortLinkTarget(slug: string | undefined, source?: string | null): string {
  const link = slug ? SHORT_LINKS[slug.toLowerCase()] : undefined;
  if (!link) return '/ciudadano';
  const cleanSource = (source ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 30);
  const params = new URLSearchParams({
    utm_source: cleanSource || 'video',
    utm_medium: 'video',
    utm_campaign: link.campaign,
    utm_content: slug!.toLowerCase(),
  });
  return `${link.to}?${params.toString()}`;
}
