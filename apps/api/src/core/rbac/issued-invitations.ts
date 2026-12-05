import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ORG_ROLES, Role } from '@adoptafacil/contracts';

type Db = Pick<Prisma.TransactionClient, 'userRole' | 'organizationInvitation'>;

/** Who may issue an invitation of this kind (as `InvitationsService.create` enforces). */
function canIssue(held: readonly string[], invited: { role: string; signerRole: string | null }) {
  if (held.includes(Role.Owner)) return true;
  if (!held.includes(Role.Administrator)) return false;
  // Only an Owner invites another Owner or links a signer.
  return invited.role !== Role.Owner && !invited.signerRole;
}

async function heldRoles(db: Db, organizationId: string, userId: string): Promise<string[]> {
  const rows = await db.userRole.findMany({
    where: { organizationId, userId },
    select: { role: true },
  });
  return rows.map((r) => r.role);
}

/**
 * Run-8 R8-04: an invitation is the issuer's authority, written down. When the
 * issuer is removed or loses the role that allowed it, their pending
 * invitations stop working: an Administrator who is taken out cannot come
 * back as Administrator under another address with a link they sent before.
 * Call it AFTER the issuer's roles have changed.
 */
export async function revokeInvitationsIssuedBy(
  db: Db,
  organizationId: string,
  issuerUserId: string,
): Promise<number> {
  const held = await heldRoles(db, organizationId, issuerUserId);
  const pending = await db.organizationInvitation.findMany({
    where: { organizationId, invitedByUserId: issuerUserId, acceptedAt: null, revokedAt: null },
    select: { id: true, role: true, signerRole: true },
  });
  const stale = pending.filter((row) => !canIssue(held, row)).map((row) => row.id);
  if (stale.length === 0) return 0;
  const { count } = await db.organizationInvitation.updateMany({
    where: { id: { in: stale }, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count;
}

/**
 * The same rule when the invitation is accepted, for any path that changed the
 * issuer's roles without going through the revocation above.
 */
export async function assertIssuerStillEntitled(
  db: Db,
  row: { organizationId: string; invitedByUserId: string; role: string; signerRole: string | null },
  invalidMessage: string,
): Promise<void> {
  // Platform staff invitations follow their own dual-control rules.
  if (!(ORG_ROLES as readonly string[]).includes(row.role)) return;
  const held = await heldRoles(db, row.organizationId, row.invitedByUserId);
  if (!canIssue(held, row)) throw new BadRequestException(invalidMessage);
}
