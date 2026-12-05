import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Run-6 R6-01: whoever registered an organization with someone else's
 * address keeps that account until the real owner proves the mailbox. Until
 * the ACTOR's own address is proven, nothing that brings in a co-owner or
 * moves money may happen: inviting or promoting an Owner/Administrator, or
 * connecting Mercado Pago. Members who accepted an invitation are verified
 * (they opened the emailed link), so this only stops an unproven registrant.
 */
export const MAILBOX_PROOF_REQUIRED_MESSAGE =
  'Confirma primero el correo de tu cuenta (revisa tu bandeja o pide otro enlace en tu perfil).';

export async function assertMailboxProven(
  db: Pick<Prisma.TransactionClient, 'authCredential'>,
  userId: string,
): Promise<void> {
  const credential = await db.authCredential.findUnique({
    where: { userId },
    select: { emailVerifiedAt: true },
  });
  if (!credential?.emailVerifiedAt) {
    throw new ForbiddenException({
      code: 'EMAIL_NOT_VERIFIED',
      message: MAILBOX_PROOF_REQUIRED_MESSAGE,
    });
  }
}
