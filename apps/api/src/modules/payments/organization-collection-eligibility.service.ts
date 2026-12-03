import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isFormalState } from '../reports/report-legal-effect';

/**
 * Who may OPEN a new online collection (owner's decision P1-2, 2026-11-07):
 * the organization must be operationally `approved` AND minimally formalized
 * (a legal person: ESAL, formalizada or esal_rte). Suspending an organization
 * is the platform's only lever against fraud, because the money goes straight
 * to the organization's own Mercado Pago account, so a suspended, rejected,
 * draft, unreviewed or informal organization never opens a charge.
 *
 * One predicate for every collecting path (donations, custody pay links,
 * sponsorships), so the rule cannot be enforced in one path and forgotten in
 * the parallel one (run-final A1 / M1). It only gates NEW charges: settling an
 * order that was already paid keeps working, since that money is already in
 * the organization's account and the books must match it.
 */
@Injectable()
export class OrganizationCollectionEligibilityService {
  constructor(private readonly prisma: PrismaService) {}

  async mayCollect(organizationId: string): Promise<boolean> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });
    if (org?.status !== 'approved') return false;
    // organization_profiles is tenant-scoped (RLS): read it in the org's context.
    const profile = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationProfile.findUnique({
        where: { organizationId },
        select: { formalizationState: true },
      }),
    );
    return isFormalState(profile?.formalizationState ?? 'informal');
  }
}
