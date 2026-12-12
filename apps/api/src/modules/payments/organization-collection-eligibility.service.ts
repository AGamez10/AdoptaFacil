import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DocumentType,
  INFORMAL_DONATIONS_MONTHLY_CAP_COP,
  type DonationRecipientKind,
} from '@adoptafacil/contracts';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { isFormalState } from '../reports/report-legal-effect';

/** Why a one-off donation cannot be opened (never shown raw to a donor). */
export type DonationRefusal =
  /** Not `approved` by the platform (draft, under review, suspended, rejected). */
  | 'not_approved'
  /** Not a legal person and informal donations are switched off. */
  | 'not_formal'
  /** Not a legal person and the platform has not approved the ID of the
   *  responsible person (`legal_representative_id`). */
  | 'identity_unverified';

export interface DonationEligibility {
  allowed: boolean;
  /** Who receives the money, when `allowed`. */
  recipientKind?: DonationRecipientKind;
  refusal?: DonationRefusal;
}

/** Colombia has no daylight saving: UTC-5 all year. */
const COLOMBIA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Start (UTC instant) of the current calendar month in Colombia. */
export function colombiaMonthStart(now: Date): Date {
  const local = new Date(now.getTime() - COLOMBIA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + COLOMBIA_OFFSET_MS);
}

/**
 * A pending charge only counts toward the monthly cap for this long: enough to
 * stop many parallel checkouts from overshooting it, short enough that an
 * abandoned Mercado Pago checkout does not block the rescuer for the month.
 */
export const PENDING_HOLD_MS = 60 * 60 * 1000;

/**
 * Who may OPEN a new online collection. One service for every collecting path
 * (donations, custody pay links, sponsorships), so a rule cannot be enforced
 * in one path and forgotten in the parallel one (run-final A1 / M1). It only
 * gates NEW charges: settling an order that was already paid keeps working,
 * since that money is already in the organization's account and the books
 * must match it.
 *
 * - Sponsorships (recurring) and custody pay links: `mayCollect`, a legal
 *   person only (owner's decision P1-2, 2026-11-07, unchanged).
 * - One-off donations: `donationEligibility`. Owner's decision 2026-12-12:
 *   informal rescuers and foster homes collect too, so all the money of animal
 *   rescue goes through here and stays auditable, with controls: the ID of the
 *   responsible person approved by the platform, a monthly cap
 *   (`INFORMAL_DONATIONS_MONTHLY_CAP_COP`), an explicit notice the donor
 *   accepts, and a plain receipt (never a certificate).
 *
 * In every case the organization must be operationally `approved`: suspending
 * it is the platform's lever against fraud, because the money goes straight to
 * its own Mercado Pago account.
 */
@Injectable()
export class OrganizationCollectionEligibilityService {
  private readonly informalDonationsEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() config?: ConfigService<Env, true>,
  ) {
    this.informalDonationsEnabled = config?.get('INFORMAL_DONATIONS', { infer: true }) !== 'off';
  }

  /** Sponsorships and custody: approved AND a legal person. */
  async mayCollect(organizationId: string): Promise<boolean> {
    if (!(await this.isApproved(organizationId))) return false;
    const state = await this.formalizationState(organizationId);
    return isFormalState(state);
  }

  /** One-off donations (organization, animal or campaign concept). */
  async donationEligibility(organizationId: string): Promise<DonationEligibility> {
    if (!(await this.isApproved(organizationId))) {
      return { allowed: false, refusal: 'not_approved' };
    }
    // organization_profiles and organization_documents are tenant-scoped
    // (RLS): read them in the organization's own context.
    const { state, identityApproved } = await this.prisma.withOrgContext(
      organizationId,
      async (tx) => {
        const profile = await tx.organizationProfile.findUnique({
          where: { organizationId },
          select: { formalizationState: true },
        });
        const formal = isFormalState(profile?.formalizationState ?? 'informal');
        if (formal || !this.informalDonationsEnabled) {
          return { state: profile?.formalizationState ?? 'informal', identityApproved: false };
        }
        // Latest version of the ID only: a newer upload under review (or
        // observed) replaces the approved one until the platform decides.
        const id = await tx.organizationDocument.findFirst({
          where: { organizationId, type: DocumentType.LegalRepresentativeId },
          orderBy: { version: 'desc' },
          select: { status: true, expiresAt: true },
        });
        const approved =
          id?.status === 'approved' && (id.expiresAt === null || id.expiresAt > new Date());
        return { state: profile?.formalizationState ?? 'informal', identityApproved: approved };
      },
    );
    if (isFormalState(state)) return { allowed: true, recipientKind: 'legal_entity' };
    if (!this.informalDonationsEnabled) return { allowed: false, refusal: 'not_formal' };
    if (!identityApproved) return { allowed: false, refusal: 'identity_unverified' };
    return { allowed: true, recipientKind: 'natural_person' };
  }

  /**
   * Pesos already committed this Colombian calendar month by an organization:
   * approved donations plus very recent pending ones (`PENDING_HOLD_MS`).
   * Refunded, reversed and declined charges do not count.
   */
  async donationsThisMonth(organizationId: string, now: Date = new Date()): Promise<number> {
    const since = colombiaMonthStart(now);
    const pendingSince = new Date(now.getTime() - PENDING_HOLD_MS);
    const total = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.donation.aggregate({
        _sum: { intendedAmount: true },
        where: {
          organizationId,
          createdAt: { gte: since },
          OR: [{ status: 'approved' }, { status: 'pending', createdAt: { gte: pendingSince } }],
        },
      }),
    );
    return total._sum.intendedAmount ?? 0;
  }

  /** The monthly cap for an organization that is not a legal person. */
  get informalMonthlyCap(): number {
    return INFORMAL_DONATIONS_MONTHLY_CAP_COP;
  }

  private async isApproved(organizationId: string): Promise<boolean> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });
    return org?.status === 'approved';
  }

  private async formalizationState(organizationId: string): Promise<string> {
    const profile = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationProfile.findUnique({
        where: { organizationId },
        select: { formalizationState: true },
      }),
    );
    return profile?.formalizationState ?? 'informal';
  }
}
