import type {
  LostFoundKind,
  LostFoundReportPublic,
  LostFoundReportsPage,
  PetSpecies,
} from '@adoptafacil/contracts';

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export interface ListLostFoundParams {
  kind?: LostFoundKind;
  species?: PetSpecies;
  city?: string;
  reunited?: boolean;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

/**
 * Avisos PÚBLICOS de perdidos y encontrados: `GET /public/lost-found`. Sin
 * token. Mismo blindaje que el resto de catálogos públicos: `.items` siempre
 * es un array.
 */
export async function listPublicLostFound({
  kind,
  species,
  city,
  reunited,
  limit,
  offset,
  signal,
}: ListLostFoundParams = {}): Promise<LostFoundReportsPage> {
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (species) params.set('species', species);
  if (city?.trim()) params.set('city', city.trim());
  if (reunited) params.set('reunited', 'true');
  if (typeof limit === 'number') params.set('limit', String(limit));
  if (typeof offset === 'number') params.set('offset', String(offset));
  const qs = params.toString();
  const response = await fetch(
    `${API_BASE}/public/lost-found${qs ? `?${qs}` : ''}`,
    signal ? { signal } : undefined,
  );
  if (!response.ok) throw new Error('error');
  const body = (await response.json()) as Partial<LostFoundReportsPage> | null;
  const items = Array.isArray(body?.items) ? body.items : [];
  return {
    items,
    total: typeof body?.total === 'number' ? body.total : items.length,
    limit: typeof body?.limit === 'number' ? body.limit : items.length,
    offset: typeof body?.offset === 'number' ? body.offset : 0,
  };
}

/** Un aviso público por id, o `null` si no existe, venció o se cerró. */
export async function getPublicLostFound(
  id: string,
  signal?: AbortSignal,
): Promise<LostFoundReportPublic | null> {
  const response = await fetch(
    `${API_BASE}/public/lost-found/${encodeURIComponent(id)}`,
    signal ? { signal } : undefined,
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('error');
  return (await response.json()) as LostFoundReportPublic;
}
