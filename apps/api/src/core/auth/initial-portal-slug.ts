import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';

/** Same rule as the profile form (`org.schemas.ts` slug): a-z, 0-9, single hyphens, ≤ 63. */
const MAX_SLUG = 63;
const SUFFIX_ATTEMPTS = 4;

/**
 * "Fundación Huellas de Amor" → "fundacion-huellas-de-amor". Mirrors the
 * web's `slugify` (apps/web/src/features/org/validation.ts). Empty when the
 * name has no letters or digits at all.
 */
export function portalSlugFromName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
}

/** Candidates in order: the clean name, then the name plus a short random tail. */
export function portalSlugCandidates(name: string, random = () => randomBytes(3).toString('hex')) {
  const base = portalSlugFromName(name) || 'organizacion';
  const tails = Array.from({ length: SUFFIX_ATTEMPTS }, () => random());
  return [base, ...tails.map((tail) => `${base.slice(0, MAX_SLUG - tail.length - 1)}-${tail}`)];
}

/**
 * Gives a NEW organization its public portal address right at registration
 * (owner decision 2026-12-14: without it there is no link to share). Runs in
 * the registration transaction, under the new org's RLS context. The slug is
 * unique across ALL organizations, which this org cannot see, so each try is
 * an `INSERT … ON CONFLICT DO NOTHING`: a taken slug inserts nothing (and never
 * aborts the transaction) and the next candidate is tried. Returns the slug, or
 * null if every candidate was taken: the org still registers and can choose
 * one later in its profile.
 */
export async function assignInitialPortalSlug(
  tx: Prisma.TransactionClient,
  organizationId: string,
  organizationName: string,
): Promise<string | null> {
  for (const candidate of portalSlugCandidates(organizationName)) {
    const inserted = await tx.$queryRaw<Array<{ slug: string }>>(Prisma.sql`
      INSERT INTO organization_profiles (id, organization_id, slug, updated_at)
      VALUES (gen_random_uuid(), ${organizationId}::uuid, ${candidate}, now())
      ON CONFLICT DO NOTHING
      RETURNING slug
    `);
    if (inserted.length > 0) return inserted[0].slug;
  }
  return null;
}
