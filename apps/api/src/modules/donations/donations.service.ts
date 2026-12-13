import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  CampaignStatus,
  computeBreakdown,
  mercadoPagoSettledBreakdown,
  type MercadoPagoCollectorCredentials,
  type CreateDonationInput,
  type Donation,
  type DonationCertificate,
  type DonationDonor,
  type DonationReceipt,
  type DonationStatus,
  type DonationPublicStatus,
  type DonationWithReceipt,
  type DonationOrganizationAvailability,
  type PublicDonationDirectory,
  type GuestDonationAccess,
  type NormalizedWebhookEvent,
  type PaymentBreakdown,
  type PaymentConcept,
  type PaymentPort,
  type WebhookVerificationContext,
  requiredGuestLegalDocuments,
} from '@adoptafacil/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContextService } from '../../core/tenant/tenant-context.service';
import { AuditService } from '../../core/audit/audit.service';
import { InboxService } from '../../core/notifications/inbox/inbox.service';
import { PAYMENT_PORT } from '../../core/payments/payment.port';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../../core/notifications/notification.port';
import type { RequestUser } from '../../core/auth/auth.types';
import { requireCompleteProfile } from '../../core/auth/require-complete-profile';
import { LegalService, type LegalRequestContext } from '../../core/legal/legal.service';
import type { Env } from '../../config/env.validation';
import { CampaignFundingService } from '../campaigns/campaign-funding.service';
import { DonationCertificatesService } from './donation-certificates.service';
import { buildDonationAccessLink } from './donation-access-link';
import { MercadoPagoConnectionsService } from '../payments/mercadopago-connections.service';
import { CustodyOnlinePaymentsService } from '../custody/custody-online-payments.service';
import { SponsorshipSettlementService } from '../sponsorships/sponsorship-settlement.service';
import {
  MERCADOPAGO_REFERENCE_PREFIX,
  mercadoPagoNotificationType,
} from '../../core/payments/mercadopago-payment.adapter';
import { OrganizationCollectionEligibilityService } from '../payments/organization-collection-eligibility.service';
import {
  rankDirectory,
  toDirectoryOrganization,
  type RawDirectoryOrganization,
} from './donation-directory';

/** Tope del directorio público de donación (la función SQL recorta a 300). */
const DONATION_DIRECTORY_LIMIT = 200;

/**
 * How long a guest's donation access link (magic link) stays valid (client's
 * own words, final: "acceso seguro... con expiración"). Unlike the password-
 * reset token this is NOT single-use — the guest may re-open it repeatedly —
 * and the TTL is generous (30 days) because it's informational access to a
 * receipt/certificate, not a sensitive account mutation.
 */
const DONATION_ACCESS_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días

/** Row shape returned by the SECURITY DEFINER donation functions (snake_case). */
interface DonationRow {
  id: string;
  organization_id: string;
  donor_user_id: string | null;
  concept_kind: string;
  concept_id: string;
  intended_amount: number;
  amount_charged: number;
  currency: string;
  breakdown: PaymentBreakdown;
  collection_id: string;
  idempotency_key: string;
  status: string;
  payer: DonationDonor | null;
  anonymous: boolean;
  created_at: Date;
  updated_at: Date;
}

interface ReceiptRow {
  id: string;
  organization_id: string;
  donation_id: string;
  dedup_key: string;
  donor: DonationDonor;
  intended_amount: number;
  breakdown: PaymentBreakdown;
  issued_at: Date;
  created_at: Date;
}

/** Row shape returned by `donation_certificate_by_donation` (snake_case; same
 *  `payload` shape as `DonationCertificatesService`'s own `CertificateRow`). */
interface AccessCertificateRow {
  id: string;
  organization_id: string;
  donation_id: string;
  code: string;
  payload: {
    organizationName: string;
    organizationNit: string;
    donorName: string;
    amount: number;
    currency: string;
  };
  content_hash: string;
  issued_at: Date;
}

type DonationModel = Prisma.DonationGetPayload<{ include: { receipt: true } }>;
type ReceiptModel = Prisma.DonationReceiptGetPayload<Record<string, never>>;

/** Outcome of applying a (verified) gateway webhook. */
export interface WebhookOutcome {
  applied: boolean;
  status: DonationStatus | null;
  donationId: string | null;
}

@Injectable()
export class DonationsService {
  private readonly logger = new Logger('Donations');
  private readonly webBaseUrl: string;
  private readonly certificatesEnabled: boolean;
  /**
   * Any driver but `fake` ⇒ every charge needs the organization's own
   * connected account. No real gateway is wired today, so outside dev/test
   * (`fake`) donations are refused with a clear message.
   */
  private readonly requiresCollector: boolean;
  /** ADR-PAG-003: Mercado Pago driver ⇒ the collector is the org's OAuth grant. */
  private readonly mercadopago: boolean;
  /** `INFORMAL_DONATIONS=on` (default): non-formalized orgs may collect donations. */
  private readonly informalDonations: boolean;

  private readonly collectionEligibility: OrganizationCollectionEligibilityService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContextService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PORT) private readonly payment: PaymentPort,
    @Inject(NOTIFICATION_PORT) private readonly notifications: NotificationPort,
    private readonly campaignFunding: CampaignFundingService,
    private readonly certificates: DonationCertificatesService,
    config: ConfigService<Env, true>,
    private readonly legal: LegalService,
    @Optional() private readonly mercadopagoConnections?: MercadoPagoConnectionsService,
    @Optional() private readonly inbox?: InboxService,
    @Optional() private readonly sponsorshipSettlement?: SponsorshipSettlementService,
    @Optional() private readonly custodyPayments?: CustodyOnlinePaymentsService,
  ) {
    this.webBaseUrl = config.get('WEB_BASE_URL', { infer: true });
    this.collectionEligibility = new OrganizationCollectionEligibilityService(prisma, config);
    this.certificatesEnabled =
      config.get('FEATURE_DONATION_CERTIFICATES', { infer: true }) === true;
    const driver = config.get('PAYMENT_DRIVER', { infer: true });
    this.requiresCollector = driver !== 'fake';
    this.mercadopago = driver === 'mercadopago';
    this.informalDonations = config.get('INFORMAL_DONATIONS', { infer: true }) !== 'off';
  }

  private requireOrgId(): string {
    const organizationId = this.tenant.getOrganizationId();
    if (!organizationId) {
      throw new ForbiddenException('Missing tenant context');
    }
    return organizationId;
  }

  /**
   * Create a donation as an authenticated PERSON OR a GUEST (§M05, P1 +
   * guest-checkout requirement: donating must never require an account/login).
   * The donation lands in the BENEFICIARY org's tenant via `create_donation`
   * (SECURITY DEFINER; the donor is not a member of that org, and for a guest
   * there is no donor account at all). The amounts are computed HERE with
   * `computeBreakdown` (the single source — the client never supplies amounts
   * beyond `intendedAmount`) and the collection is processed through the
   * PaymentPort.
   *
   * `actor` is `undefined` for a guest (set by `OptionalJwtAuthGuard`, which
   * never rejects the request). The profile-completion gate
   * (`requireCompleteProfile`) only applies to an authenticated Persona — it is
   * skipped entirely for a guest, who has no profile to complete. A guest MUST
   * supply at least `payer.email` (unless the donation is `anonymous`) (validated here, not in the zod schema,
   * because the requirement depends on `actor`) so there is at least one way to
   * identify/contact them about the donation; `documentId` is a separate,
   * later concern (collected only when a tax certificate is requested).
   *
   * Idempotent by (organizationId, idempotencyKey): a retry returns the SAME donation
   * without a second charge or a duplicate audit entry.
   */
  async create(
    actor: RequestUser | undefined,
    input: CreateDonationInput,
    legalContext: LegalRequestContext = {},
  ): Promise<Donation> {
    if (actor) {
      await requireCompleteProfile(this.prisma, actor);
    } else if (!input.anonymous && !input.payer?.email) {
      // Un invitado que dona de forma ANÓNIMA puede omitir sus datos (decisión
      // de producto): sin correo no hay recibo ni enlace de acceso, pero el
      // pago procede normalmente. Si NO es anónima, el correo sigue siendo obligatorio.
      throw new BadRequestException(
        'Para donar sin una cuenta necesitamos al menos tu correo electrónico.',
      );
    }
    // Un invitado no aceptó nada al registrarse: antes de cobrar y de guardar
    // sus datos debe aceptar los términos y autorizar el tratamiento (Ley 1581
    // art. 9). Una Persona autenticada ya lo hizo en su registro.
    const guestAcceptances = actor
      ? []
      : this.legal.assertAcceptances(input.legalAcceptances, requiredGuestLegalDocuments());

    const concept: PaymentConcept = input.concept ?? {
      kind: 'organization',
      id: input.organizationId,
    };

    // Idempotency pre-check (cross-tenant read): a retry short-circuits before any
    // side effect (no re-charge, no re-audit). `create_donation` also guards the race
    // with ON CONFLICT DO NOTHING, so concurrency never duplicates the row.
    const existing = await this.findByIdempotencyKey(input.organizationId, input.idempotencyKey);
    if (existing) {
      // PAY-4: the key alone never hands back a donation (and its payer's
      // name/document). Only the SAME donor replaying it gets the row; anyone
      // else gets a bare 409.
      if (!this.isSameDonor(existing, actor, input)) {
        throw new ConflictException(
          'Esta solicitud de donación ya se usó. Recarga e inténtalo de nuevo.',
        );
      }
      // No `paymentLinkUrl` here on purpose: a retry never calls the gateway
      // again, so there is no fresh link to attach — the caller's FIRST
      // response already carried the one (still-live) checkout link.
      return this.fromRow(existing);
    }

    // P1-2: only an APPROVED organization collects. Suspending an organization
    // is the platform's only lever against fraud (the money goes straight to
    // its own account), so a suspended, rejected or unreviewed one never does.
    // Owner's decision 2026-12-12: a NON-formalized one (informal rescuer,
    // foster home) collects too, once the platform approved the ID of the
    // responsible person, under a monthly cap and with the donor's explicit
    // acknowledgement that the money goes to a natural person.
    const eligibility = await this.collectionEligibility.donationEligibility(input.organizationId);
    if (!eligibility.allowed) {
      throw new ConflictException(
        'Las donaciones en línea no están disponibles por ahora para esta organización.',
      );
    }
    const naturalPerson = eligibility.recipientKind === 'natural_person';
    if (naturalPerson && input.acknowledgedNaturalPersonRecipient !== true) {
      throw new BadRequestException({
        code: 'NATURAL_PERSON_ACK_REQUIRED',
        message:
          'Esta organización no está formalizada: confirma que leíste el aviso antes de donar.',
      });
    }

    await this.assertConceptOfOrganization(input.organizationId, concept);
    if (naturalPerson) {
      await this.assertWithinInformalLimits(input.organizationId, concept, input.intendedAmount);
    }

    // ADR-PAG-001 (cobro directo, sin custodia): the charge is created with
    // the BENEFICIARY org's own connected account, so the money lands in the
    // organization's account the moment it is approved. Without a connected
    // account there is no donation: never a fallback to the platform account
    // (that fallback was custody, PAY-001). The fake driver (dev/test) keeps
    // working without one.
    // ADR-PAG-003: Mercado Pago with the org's own OAuth grant (renewed
    // first if it is about to expire). A connection that needs reconnecting
    // counts as "not connected": no donation, never a platform fallback.
    const mercadopagoCollector = this.mercadopago
      ? await this.resolveMercadoPagoCollector(input.organizationId)
      : undefined;
    if (this.requiresCollector && !mercadopagoCollector) {
      throw new ConflictException(
        'Las donaciones en línea no están disponibles por ahora para esta organización.',
      );
    }

    // Single source of the money math (RNF12); persisted verbatim. The donor
    // pays exactly `intendedAmount`; AdoptaFácil takes 0 % and no gateway fee
    // is estimated (Mercado Pago charges its own rate to the org's account).
    const breakdown = computeBreakdown(input.intendedAmount);

    // Process the collection through the port. Ids are derived from the
    // idempotency key, so a retry maps to the same collection.
    const collection = await this.payment.createCollection({
      intendedAmount: input.intendedAmount,
      currency: 'COP',
      concept,
      payer: input.payer,
      idempotencyKey: input.idempotencyKey,
      mercadopagoCollector,
    });
    if (collection.breakdown && collection.breakdown.amountCharged !== breakdown.amountCharged) {
      // The adapter must charge exactly what the donor chose (PAY-003).
      throw new ServiceUnavailableException('No pudimos preparar el pago. Inténtalo de nuevo.');
    }

    let rows: DonationRow[];
    try {
      rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
        SELECT * FROM create_donation(
          ${input.organizationId}::uuid,
          ${actor?.id ?? null}::uuid,
          ${concept.kind},
          ${concept.id}::uuid,
          ${input.intendedAmount}::int,
          ${breakdown.amountCharged}::int,
          ${JSON.stringify(breakdown)}::jsonb,
          ${collection.collectionId},
          ${input.idempotencyKey},
          ${input.payer ? JSON.stringify(input.payer) : null}::jsonb,
          ${input.anonymous ?? false}
        )
      `);
    } catch (error) {
      // `create_donation` only guards (organizationId, idempotencyKey) with
      // ON CONFLICT DO NOTHING — a repeated `collectionId` (the OTHER unique
      // constraint on `donations`) still hits Postgres and propagates as a raw
      // query error (typically P2010, real code/constraint in `meta`), same
      // class of bug as the Organizaciones slug 500.
      if (this.isCollectionConflict(error)) {
        throw new ConflictException('Ya existe una donación con este recaudo.');
      }
      throw error;
    }
    const row = rows[0];

    if (guestAcceptances.length > 0) {
      // Prueba de la autorización del invitado, en el tenant de la organización
      // beneficiaria (responsable de sus datos), atada a esta donación.
      await this.prisma.withOrgContext(input.organizationId, (tx) =>
        this.legal.recordWithTx(tx, {
          organizationId: input.organizationId,
          actorUserId: null,
          subject: { type: 'donation', donationId: row.id },
          items: guestAcceptances,
          channel: 'guest_donation',
          context: legalContext,
        }),
      );
      await this.legal.notifyAcceptance(input.payer?.email, guestAcceptances);
    }

    await this.audit.record({
      organizationId: input.organizationId,
      actorUserId: actor?.id ?? null,
      action: 'donation.created',
      entityType: 'donation',
      entityId: row.id,
      // NUNCA datos personales en claro; solo cifras/estructura.
      metadata: {
        intendedAmount: input.intendedAmount,
        amountCharged: breakdown.amountCharged,
        collectionId: collection.collectionId,
        // Prueba de que el donante vio y aceptó el aviso "recibe una persona natural".
        recipientKind: eligibility.recipientKind ?? null,
        ...(naturalPerson ? { naturalPersonNoticeAccepted: true } : {}),
      },
    });

    // `create_donation` ALWAYS seeds 'pending' (never a terminal status) —
    // the webhook is the sole, exactly-once writer of 'approved'/'declined'
    // (its `apply_donation_webhook`'s `WHERE status = 'pending'` guard is
    // also what gates receipt issuance, so the DB write here must stay
    // untouched). But a gateway may already KNOW a DECLINE synchronously — surfacing THAT in this response only
    // (never persisted) lets the donor see the real result immediately
    // instead of a misleading "confirmando tu pago" for an already-failed
    // charge. An 'approved' outcome is deliberately NOT surfaced the same
    // way: "confirmando tu pago" is still an honest message for it (the
    // webhook remains the one source that actually settles/issues the
    // receipt), and `FakePaymentAdapter.createCollection` always returns
    // 'approved' (its own deterministic double, see `payments.ts`) — eagerly
    // trusting that here would make every donation in every test/dev run
    // built on the fake driver show as already-settled before the webhook
    // ever runs, which is exactly the scenario the integration suite's
    // "pending → webhook → approved" flow exists to verify.
    const immediateStatus: DonationStatus | undefined =
      collection.status === 'declined' ? collection.status : undefined;

    // `paymentLinkUrl` is attached ONLY here, on the just-created object this
    // method returns — never persisted (see the field's doc comment on
    // `Donation`) and never present when the SAME row is read back later
    // (`fromRow` alone, used by `listMine`/`getByAccessToken`, never sets it).
    return {
      ...this.fromRow(row),
      ...(immediateStatus ? { status: immediateStatus } : {}),
      paymentLinkUrl: collection.paymentLinkUrl,
    };
  }

  /**
   * PUBLIC, minimal status read for the post-checkout "gracias" page — the
   * gateway sends the payer back with our own reference, which IS the
   * `collectionId` (see `createCollection`'s doc comment). Cross-
   * tenant (no session, no tenant context) via a bounded SECURITY DEFINER
   * function, same "never distinguish 404 reasons" principle as
   * `getByAccessToken`: an unknown reference is a single generic 404, never a
   * hint about whether one might exist. Deliberately narrow response — status/
   * amount/org name only, never the payer's identity.
   */
  async getPublicStatusByCollectionId(collectionId: string): Promise<DonationPublicStatus> {
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_collection_id(${collectionId})
    `);
    const row = rows[0];
    if (!row) {
      throw new NotFoundException('Donación no encontrada.');
    }
    const orgNames = await this.organizationNamesById([row.organization_id]);
    return {
      status: row.status as DonationStatus,
      amountCharged: row.amount_charged,
      currency: row.currency as Donation['currency'],
      organizationName: orgNames.get(row.organization_id) ?? '',
    };
  }

  /**
   * Apply a gateway webhook (fake in Ola 1). The port verifies the signature and
   * normalizes the event; `apply_donation_webhook` then settles the donation
   * (pending → approved | declined) and, on approval, emits the receipt — all
   * idempotent: a repeated delivery (same `dedupKey`) is a no-op and never emits a
   * second receipt. Both the settlement and the receipt are AUDITED (UTC).
   */
  async applyWebhook(
    payload: unknown,
    signature: string,
    context?: WebhookVerificationContext,
  ): Promise<WebhookOutcome> {
    let event: NormalizedWebhookEvent;
    try {
      event = await this.payment.verifyAndNormalizeWebhook(payload, signature, context);
    } catch (error) {
      // `verifyAndNormalizeWebhook` throws for several DISTINCT reasons (real
      // signature mismatch, the follow-up GET /v1/orders/:id failing, a
      // missing external_reference, missing headers) — this used to log ALL
      // of them as "(firma inválida)" regardless of cause, which sent a real
      // investigation down the wrong path for days chasing a signature bug
      // that wasn't the one actually failing. Logging the real message lets
      // the next failure be diagnosed from the log alone.
      this.logger.warn(`Webhook rechazado: ${(error as Error).message}`);
      throw new ForbiddenException('Webhook verification failed.');
    }

    if (!(await this.matchesExpectedPayment(event))) {
      return { applied: false, status: null, donationId: null };
    }
    return this.settle(event);
  }

  /**
   * ADR-PAG-003 — Mercado Pago notification for a payment of ONE organization
   * (`/donations/webhook/mercadopago/:organizationId`, the URL each
   * preference carries). Only `payment` notifications matter; anything else
   * is acknowledged without effect. The org id in the path only picks whose
   * grant reads the payment back: a forged one makes the read-back (and the
   * collector check) fail, so it never settles anything.
   */
  async applyMercadoPagoWebhook(
    organizationId: string,
    payload: unknown,
    signature: string,
    context: WebhookVerificationContext = {},
  ): Promise<WebhookOutcome> {
    const noop: WebhookOutcome = { applied: false, status: null, donationId: null };
    if (!this.mercadopago) {
      throw new NotFoundException();
    }
    const type = mercadoPagoNotificationType(payload, context.query);
    // `payment`: preferences created before the move to Orders; `order`: Orders.
    if (type !== 'payment' && type !== 'order') {
      return noop;
    }
    const mercadopagoCollector = await this.resolveMercadoPagoCollector(organizationId);

    let event: NormalizedWebhookEvent;
    try {
      event = await this.payment.verifyAndNormalizeWebhook(payload, signature, {
        ...context,
        mercadopagoCollector,
      });
    } catch (error) {
      this.logger.warn(`Webhook de Mercado Pago rechazado: ${(error as Error).message}`);
      throw new ForbiddenException('Webhook verification failed.');
    }

    // Reconciliation record: every verified read-back is kept, even one that
    // does not match the donation (that is exactly what reconciliation must see).
    await this.recordMercadoPagoPayment(organizationId, event);

    if (!(await this.matchesExpectedPayment(event, organizationId, mercadopagoCollector?.userId))) {
      return noop;
    }
    if (event.status === 'voided') {
      await this.recordGatewayReversal(event);
      return noop;
    }
    await this.applyMercadoPagoSettledBreakdown(organizationId, event);
    const outcome = await this.settle(event);
    await this.recordPartialRefund(event);
    return outcome;
  }

  /**
   * Orders notification (PUBLIC, one URL for the whole application). Orders has
   * no per-order notification URL, so the organization is found through the
   * `external_reference` the notification names. That value is only a HINT of
   * whose token to read the order back with: nothing is settled unless the
   * signature verifies and the order is readable with THAT organization's own
   * token (a forged reference fails the read-back), and the amount and
   * receiver still have to match the donation.
   */
  async applyMercadoPagoOrderWebhook(
    payload: unknown,
    signature: string,
    context: WebhookVerificationContext = {},
  ): Promise<WebhookOutcome> {
    const noop: WebhookOutcome = { applied: false, status: null, donationId: null };
    if (!this.mercadopago) {
      throw new NotFoundException();
    }
    if (mercadoPagoNotificationType(payload, context.query) !== 'order') {
      return noop;
    }
    const reference = (payload as { data?: { external_reference?: unknown } } | null)?.data
      ?.external_reference;
    if (typeof reference !== 'string' || !reference.startsWith(MERCADOPAGO_REFERENCE_PREFIX)) {
      return noop;
    }
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_collection_id(${reference})
    `);
    const donation = rows[0];
    if (!donation) {
      // Not a donation: maybe a month of a sponsorship (same Orders URL).
      const sponsorship = await this.sponsorshipSettlement?.applyMercadoPagoOrder(
        reference,
        payload,
        signature,
        context,
      );
      if (sponsorship?.matched) {
        return sponsorship.confirmed
          ? { applied: true, status: 'approved', donationId: null }
          : noop;
      }
      // Nor a sponsorship: maybe the online payment of a custody/boarding
      // charge. It is NOT a donation (no receipt, no certificate, no ledger
      // row); it only shares this URL.
      const custody = await this.custodyPayments?.applyMercadoPagoOrder(
        reference,
        payload,
        signature,
        context,
      );
      return custody?.applied ? { applied: true, status: null, donationId: null } : noop;
    }
    return this.applyMercadoPagoWebhook(donation.organization_id, payload, signature, context);
  }

  /**
   * Monthly reconciliation (sección 2A): re-read with the org's OWN token
   * every payment of its Mercado Pago account in [from, to) that AdoptaFácil
   * originated, and apply each one exactly like a verified notification
   * (record for reconciliation; settle a pending donation Mercado Pago already
   * approved — e.g. a lost notification —; audit a reversal). Read-only on
   * Mercado Pago: nothing is charged, refunded or moved.
   */
  async rereadMercadoPagoPayments(
    organizationId: string,
    from: Date,
    to: Date,
  ): Promise<{ fetched: number; settled: number }> {
    const adapter = this.payment as PaymentPort & {
      searchOrganizationPayments?: (
        collector: MercadoPagoCollectorCredentials,
        from: Date,
        to: Date,
      ) => Promise<NormalizedWebhookEvent[]>;
    };
    if (!this.mercadopago || typeof adapter.searchOrganizationPayments !== 'function') {
      throw new ConflictException('Mercado Pago no está habilitado como pasarela.');
    }
    const collector = await this.resolveMercadoPagoCollector(organizationId);
    if (!collector) {
      throw new ConflictException(
        'Conecta la cuenta de Mercado Pago de la organización para conciliar contra ella.',
      );
    }
    let events: NormalizedWebhookEvent[];
    try {
      events = await adapter.searchOrganizationPayments(collector, from, to);
    } catch (error) {
      this.logger.warn(`Relectura de Mercado Pago falló: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'Mercado Pago no respondió. Intenta de nuevo en unos minutos.',
      );
    }
    let settled = 0;
    for (const event of events) {
      // A custody/boarding charge paid online (not a donation): a lost
      // notification settles here, once, in the custody account.
      const custody = await this.custodyPayments?.applyReadBack(organizationId, event, collector);
      if (custody?.matched) {
        if (custody.applied && event.status === 'approved') settled++;
        continue;
      }
      await this.recordMercadoPagoPayment(organizationId, event);
      if (!(await this.matchesExpectedPayment(event, organizationId, collector.userId))) continue;
      if (event.status === 'voided') {
        await this.recordGatewayReversal(event);
        continue;
      }
      await this.applyMercadoPagoSettledBreakdown(organizationId, event);
      const outcome = await this.settle(event);
      await this.recordPartialRefund(event);
      if (outcome.applied && outcome.status === 'approved') settled++;
    }
    return { fetched: events.length, settled };
  }

  /**
   * Before an approved Mercado Pago payment settles its PENDING donation, the
   * donation's breakdown becomes the REAL one read back from Mercado Pago (what
   * the organization actually received after Mercado Pago's own fee). Nothing
   * is estimated: without a reported net the creation breakdown stays. Runs
   * before `settle`, so the receipt, the campaign total, reports and exports
   * all use the real figures. A settled donation is never rewritten.
   */
  private async applyMercadoPagoSettledBreakdown(
    organizationId: string,
    event: NormalizedWebhookEvent,
  ): Promise<void> {
    if (event.status !== 'approved' || !event.mercadopagoPayment) return;
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_collection_id(${event.collectionId})
    `);
    const donation = rows[0];
    if (!donation || donation.organization_id !== organizationId) return;
    if (donation.status !== 'pending') return;
    const breakdown = mercadoPagoSettledBreakdown(
      donation.amount_charged,
      event.mercadopagoPayment,
    );
    if (!breakdown) return;
    await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.donation.updateMany({
        where: { id: donation.id, status: 'pending' },
        data: { breakdown: breakdown as unknown as Prisma.InputJsonValue },
      }),
    );
  }

  /**
   * Upsert the per-account reconciliation row (`mercadopago_payments`, RLS)
   * from the READ-BACK snapshot. Best-effort: a failure here is logged and
   * never blocks the settlement (the notification will repeat anyway).
   */
  private async recordMercadoPagoPayment(
    organizationId: string,
    event: NormalizedWebhookEvent,
  ): Promise<void> {
    const p = event.mercadopagoPayment;
    if (!p) return;
    try {
      // A custody/boarding charge paid online is not a donation: it stays out
      // of the donations reconciliation (it lives in the custody account).
      if (await this.custodyPayments?.ownsReference(p.externalReference)) return;
      const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
        SELECT * FROM donation_by_collection_id(${p.externalReference})
      `);
      const donationId = rows[0] && rows[0].organization_id === organizationId ? rows[0].id : null;
      const toDate = (iso: string | null) => {
        if (!iso) return null;
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? null : d;
      };
      const data = {
        collectorId: p.collectorId,
        externalReference: p.externalReference,
        donationId,
        status: p.status,
        statusDetail: p.statusDetail,
        currency: p.currency,
        transactionAmount: new Prisma.Decimal(p.transactionAmount),
        netReceivedAmount: p.netReceivedAmount ? new Prisma.Decimal(p.netReceivedAmount) : null,
        transactionAmountRefunded: p.transactionAmountRefunded
          ? new Prisma.Decimal(p.transactionAmountRefunded)
          : null,
        feeDetails: p.feeDetails as Prisma.InputJsonValue,
        refunds: p.refunds as Prisma.InputJsonValue,
        paymentTypeId: p.paymentTypeId,
        paymentMethodId: p.paymentMethodId,
        dateApproved: toDate(p.dateApproved),
        moneyReleaseDate: toDate(p.moneyReleaseDate),
      };
      await this.prisma.withOrgContext(organizationId, (tx) =>
        tx.mercadoPagoPayment.upsert({
          where: { organizationId_mpPaymentId: { organizationId, mpPaymentId: p.paymentId } },
          create: { organizationId, mpPaymentId: p.paymentId, ...data },
          update: data,
        }),
      );
    } catch (error) {
      this.logger.warn(
        `No se pudo guardar el pago ${p.paymentId} para conciliación: ${(error as Error).message}`,
      );
    }
  }

  /**
   * A refund, cancellation or chargeback reported by the gateway. The
   * donation and its receipt are never rewritten (append-only history);
   * the reversal is AUDITED on the org's log so reconciliation and the org
   * see it. Idempotent per gateway event (audit carries the dedup key).
   */
  /**
   * Run-final V2: a stored "approved" row is not proof the money is still
   * there. Mercado Pago may list one Orders payment under a second id (the
   * classic /v1/payments id), so the same money can be stored twice and the
   * stale twin would hide the real refund. Each sibling is read back NOW with
   * the organization's token: only what Mercado Pago still reports approved
   * counts, and the ledger row is refreshed. A sibling that cannot be read
   * (e.g. an order payment id) keeps counting, as before.
   */
  private async siblingsStillApproved(organizationId: string, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const adapter = this.payment as PaymentPort & {
      readOrganizationPayment?: (
        collector: MercadoPagoCollectorCredentials,
        paymentId: string,
      ) => Promise<NormalizedWebhookEvent>;
    };
    const collector =
      typeof adapter.readOrganizationPayment === 'function'
        ? await this.resolveMercadoPagoCollector(organizationId).catch(() => null)
        : null;
    if (!collector || !adapter.readOrganizationPayment) return ids.length;
    let approved = 0;
    for (const id of ids) {
      try {
        const fresh = await adapter.readOrganizationPayment(collector, id);
        await this.recordMercadoPagoPayment(organizationId, fresh);
        if (fresh.mercadopagoPayment?.status === 'approved') approved++;
      } catch {
        approved++;
      }
    }
    return approved;
  }

  private async recordGatewayReversal(event: NormalizedWebhookEvent): Promise<void> {
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_collection_id(${event.collectionId})
    `);
    const donation = rows[0];
    if (!donation) return;
    // Auditoría run-4 N2: solo se revierte lo que se pagó. Una donación que no
    // está aprobada no tiene dinero que devolver, y si OTRO pago aprobado de la
    // misma referencia sigue vigente, el reverso de un intento hermano no toca
    // la donación que ese otro pago liquidó.
    if (donation.status !== 'approved') return;
    const reversedPaymentId = event.mercadopagoPayment?.paymentId;
    if (reversedPaymentId) {
      const siblings = await this.prisma.withOrgContext(donation.organization_id, (tx) =>
        tx.mercadoPagoPayment.findMany({
          where: {
            organizationId: donation.organization_id,
            externalReference: event.collectionId,
            status: 'approved',
            mpPaymentId: { not: reversedPaymentId },
            // Only a FULL payment of this donation keeps it paid (a stray
            // payment for another amount never settled it).
            transactionAmount: new Prisma.Decimal(donation.amount_charged),
          },
          select: { mpPaymentId: true },
        }),
      );
      const stillPaid = await this.siblingsStillApproved(
        donation.organization_id,
        siblings.map((row) => row.mpPaymentId),
      );
      if (stillPaid > 0) {
        this.logger.warn(
          `Reverso de un intento hermano ignorado: ${event.collectionId} sigue pagada por otro pago.`,
        );
        return;
      }
    }
    const gatewayStatus = event.mercadopagoPayment?.status;
    const reason =
      gatewayStatus === 'refunded' ||
      gatewayStatus === 'charged_back' ||
      gatewayStatus === 'cancelled'
        ? gatewayStatus
        : 'voided';
    const recorded = await this.prisma.withOrgContext(donation.organization_id, async (tx) => {
      // One reversal per donation (UNIQUE donation_id): a repeated
      // notification records and audits nothing new.
      const { count } = await tx.donationReversal.createMany({
        data: [
          {
            organizationId: donation.organization_id,
            donationId: donation.id,
            reason,
            dedupKey: event.dedupKey,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return false;
      await this.audit.recordWithTx(tx, {
        organizationId: donation.organization_id,
        actorUserId: null,
        action: 'donation.reversed_at_gateway',
        entityType: 'donation',
        entityId: donation.id,
        metadata: {
          collectionId: event.collectionId,
          dedupKey: event.dedupKey,
          previousStatus: donation.status,
          reason,
        },
      });
      // The donation and its receipt stay as the record of what happened,
      // but a tax certificate for money that went back is no longer valid.
      const certificate = await tx.donationCertificate.findUnique({
        where: { donationId: donation.id },
        select: { id: true, code: true },
      });
      if (certificate) {
        await this.audit.recordWithTx(tx, {
          organizationId: donation.organization_id,
          actorUserId: null,
          action: 'donation.certificate_revoked',
          entityType: 'donation_certificate',
          entityId: certificate.id,
          metadata: { donationId: donation.id, code: certificate.code, reason },
        });
      }
      return true;
    });
    // P1-1: the money that went back to the donor stops counting toward its
    // campaign (exactly once; reports, dashboards and exports already exclude
    // reversed donations).
    if (recorded && donation.concept_kind === 'campaign') {
      try {
        await this.campaignFunding.reverseCollection(event.collectionId);
      } catch (error) {
        this.logger.error(
          `No se pudo restar la reversa ${event.collectionId} de su campaña: ${(error as Error).message}`,
        );
      }
    }
  }

  /**
   * Auditoría run-final M3: Mercado Pago reporta un reembolso PARCIAL como un
   * pago que sigue aprobado (orden `processed`) con un total reembolsado. Lo
   * reembolsado deja de contar para la campaña (solo lo nuevo, una vez) y el
   * certificado tributario queda anulado desde el primer reembolso. El recibo
   * y la donación no se reescriben (historia append-only). Un reembolso total
   * llega como `voided` y sigue por `recordGatewayReversal`.
   */
  private async recordPartialRefund(event: NormalizedWebhookEvent): Promise<void> {
    const refundedTotal = event.refundedAmount ?? 0;
    if (event.status !== 'approved' || refundedTotal <= 0) return;
    const rows = await this.prisma.$queryRaw<
      Array<{
        organization_id: string;
        donation_id: string;
        previous_refunded: number;
        refunded_amount: number;
        campaign_id: string | null;
        campaign_subtracted: number;
        first_refund: boolean;
      }>
    >(Prisma.sql`
      SELECT * FROM apply_donation_partial_refund(${event.collectionId}, ${refundedTotal}::int)
    `);
    const applied = rows[0];
    if (!applied) return;
    await this.prisma.withOrgContext(applied.organization_id, async (tx) => {
      await this.audit.recordWithTx(tx, {
        organizationId: applied.organization_id,
        actorUserId: null,
        action: 'donation.partially_refunded',
        entityType: 'donation',
        entityId: applied.donation_id,
        metadata: {
          collectionId: event.collectionId,
          dedupKey: event.dedupKey,
          previousRefunded: applied.previous_refunded,
          refundedAmount: applied.refunded_amount,
        },
      });
      if (applied.campaign_id && applied.campaign_subtracted > 0) {
        await this.audit.recordWithTx(tx, {
          organizationId: applied.organization_id,
          actorUserId: null,
          action: 'campaign.funding_reversed',
          entityType: 'campaign',
          entityId: applied.campaign_id,
          metadata: {
            collectionId: event.collectionId,
            net: applied.campaign_subtracted,
            partial: true,
          },
        });
      }
      if (applied.first_refund) {
        const certificate = await tx.donationCertificate.findUnique({
          where: { donationId: applied.donation_id },
          select: { id: true, code: true },
        });
        if (certificate) {
          await this.audit.recordWithTx(tx, {
            organizationId: applied.organization_id,
            actorUserId: null,
            action: 'donation.certificate_revoked',
            entityType: 'donation_certificate',
            entityId: certificate.id,
            metadata: {
              donationId: applied.donation_id,
              code: certificate.code,
              reason: 'partially_refunded',
            },
          });
        }
      }
    });
  }

  /** When the gateway reversed this donation (refund/chargeback), or null. */
  private async reversedAt(donationId: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ at: Date | null }>>(Prisma.sql`
      SELECT donation_reversed_at(${donationId}::uuid) AS at
    `);
    return rows[0]?.at ? rows[0].at.toISOString() : null;
  }

  /** Settle a verified, matching event (shared by every gateway). */
  private async settle(event: NormalizedWebhookEvent): Promise<WebhookOutcome> {
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM apply_donation_webhook(
        ${event.collectionId},
        ${event.status},
        ${event.dedupKey}
      )
    `);
    const donation = rows[0];
    if (!donation) {
      // Recaudo desconocido o ya liquidado ⇒ no-op idempotente (webhook duplicado).
      return { applied: false, status: null, donationId: null };
    }

    const status = donation.status as DonationStatus;
    await this.audit.record({
      organizationId: donation.organization_id,
      actorUserId: null,
      action: status === 'approved' ? 'donation.approved' : 'donation.declined',
      entityType: 'donation',
      entityId: donation.id,
      metadata: { collectionId: event.collectionId, dedupKey: event.dedupKey },
    });

    if (status === 'approved') {
      await this.audit.record({
        organizationId: donation.organization_id,
        actorUserId: null,
        action: 'donation.receipt.issued',
        entityType: 'donation_receipt',
        entityId: donation.id,
        metadata: { dedupKey: event.dedupKey },
      });

      if (donation.concept_kind === 'campaign') {
        await this.applyCampaignFunding(donation.organization_id, donation.id, event.collectionId);
      }

      // F-3 (RF14): certificado real, emitido junto al recibo. Best-effort y
      // sin gating aquí — el servicio decide si la org es ESAL-RTE elegible;
      // si no lo es, simplemente no emite nada (no es un fallo del webhook).
      // Ola 1 (R1-1, D9): solo con FEATURE_DONATION_CERTIFICATES encendido.
      // run-final M3: a payment that already carries a refund is never certified.
      if (this.certificatesEnabled && !((event.refundedAmount ?? 0) > 0)) {
        await this.certificates.tryIssueForApprovedDonation({
          donationId: donation.id,
          organizationId: donation.organization_id,
          donorName: donation.payer?.fullName,
          amount: donation.intended_amount,
          currency: donation.currency,
        });
      }

      // Client requirement (final): a GUEST donor (no account) must be able to
      // check their donation later WITHOUT registering. Only for a guest
      // (donor_user_id IS NULL) — an authenticated donor already has
      // `/donations/mine`. Best-effort, same reasoning as the certificate
      // above: the donation is already approved and its receipt already
      // issued, so a failure here must never fail the webhook response.
      if (!donation.donor_user_id && donation.payer?.email) {
        await this.issueGuestAccessLink(
          donation.id,
          donation.organization_id,
          donation.payer.email,
          donation.intended_amount,
        );
      } else if (donation.donor_user_id && donation.payer?.email) {
        // An authenticated donor gets the same thank-you, pointing to "Mis
        // donaciones" instead of a magic link. Runs once per donation: a
        // duplicate webhook returns no row from apply_donation_webhook.
        await this.sendDonationThanks(
          donation.id,
          donation.organization_id,
          donation.payer.email,
          donation.intended_amount,
          `${this.webBaseUrl.replace(/\/+$/, '')}/mis-donaciones`,
        );
      }
      await this.notifyApprovedDonation(
        donation.id,
        donation.organization_id,
        donation.donor_user_id,
        donation.intended_amount,
      );
    }

    return { applied: true, status, donationId: donation.id };
  }

  /**
   * Generates + persists a guest donation access token (hashed, never stored
   * in clear — same principle as the password-reset token) and emails the
   * resulting "magic link" through the shared NotificationPort. NOT under
   * tenant context: `DonationAccessLink` carries no `organizationId` and no
   * RLS (anonymous lookup table, same reasoning as `PasswordResetToken`).
   * Best-effort: logs and swallows on failure, never throws into the webhook.
   */
  private async issueGuestAccessLink(
    donationId: string,
    organizationId: string,
    payerEmail: string,
    amount?: number,
  ): Promise<void> {
    try {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      await this.prisma.donationAccessLink.create({
        data: {
          donationId,
          tokenHash,
          expiresAt: new Date(Date.now() + DONATION_ACCESS_LINK_TTL_MS),
        },
      });
      await this.audit.record({
        organizationId,
        actorUserId: null,
        action: 'donation.access_link_issued',
        entityType: 'donation',
        entityId: donationId,
        // Nunca el token/enlace en claro — solo que se emitió.
        metadata: {},
      });

      const accessLink = buildDonationAccessLink(this.webBaseUrl, token);
      const organizationName = await this.organizationName(organizationId);
      await this.notifications.send({
        to: payerEmail,
        // One thank-you per donation, even if the gateway repeats the webhook.
        idempotencyKey: `donation.thanks:${donationId}`,
        // Branded, superadmin-editable copy; subject/body below are the fallback.
        template: {
          event: 'donation.thanks',
          organizationName,
          organizationId,
          data: { enlace: accessLink, monto: amount },
        },
        subject: 'Tu comprobante de donación en AdoptaFácil',
        body:
          'Hola,\n\n' +
          '¡Gracias por tu donación! Tu pago fue confirmado.\n' +
          'Puedes consultar el estado, el recibo y el certificado (si aplica) de tu donación ' +
          'en cualquier momento, sin necesidad de crear una cuenta, con este enlace ' +
          '(disponible durante 30 días):\n\n' +
          `${accessLink}\n\n` +
          'Guarda este correo si quieres volver a consultarlo más adelante.',
      });
    } catch (error) {
      // Nunca el token/enlace/correo en el log — solo que el intento falló.
      this.logger.warn(
        `No se pudo emitir el enlace de acceso de invitado para donation=${donationId}: ${(error as Error).message}`,
      );
    }
  }

  /** Best-effort thank-you for an authenticated donor (never fails the webhook). */
  private async sendDonationThanks(
    donationId: string,
    organizationId: string,
    payerEmail: string,
    amount: number,
    link: string,
  ): Promise<void> {
    try {
      const organizationName = await this.organizationName(organizationId);
      await this.notifications.send({
        to: payerEmail,
        idempotencyKey: `donation.thanks:${donationId}`,
        subject: 'Gracias por tu donación en AdoptaFácil',
        body:
          'Hola,\n\n¡Gracias por tu donación! Tu pago fue confirmado.\n' +
          `Puedes ver el recibo y el certificado (si aplica) en "Mis donaciones": ${link}`,
        template: {
          event: 'donation.thanks',
          organizationName,
          organizationId,
          data: { enlace: link, monto: amount },
        },
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar el agradecimiento de la donación: ${(error as Error).message}`,
      );
    }
  }

  /** Avisos en la plataforma de una donación aprobada (una sola vez por donación). */
  private async notifyApprovedDonation(
    donationId: string,
    organizationId: string,
    donorUserId: string | null | undefined,
    amount: number,
  ): Promise<void> {
    if (!this.inbox) return;
    const money = new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(amount);
    await this.inbox.toOrgStaff(organizationId, {
      kind: 'donations.received',
      tone: 'success',
      title: `Recibieron una donación de ${money}`,
      body: 'El pago fue confirmado. Mira el detalle en Donaciones recibidas.',
      href: `/donaciones-recibidas?foco=${donationId}`,
      dedupeKey: `donation:${donationId}`,
    });
    if (donorUserId) {
      const organizationName = (await this.organizationName(organizationId)) ?? 'la organización';
      await this.inbox.toUser(donorUserId, {
        kind: 'donations.thanks',
        tone: 'kudos',
        title: `¡Gracias por tu donación de ${money} a ${organizationName}!`,
        body: 'Tu pago fue confirmado. El recibo está en "Mis donaciones".',
        href: `/mis-donaciones?foco=${donationId}`,
        dedupeKey: `donation_thanks:${donationId}`,
      });
    }
  }

  private async organizationName(organizationId: string): Promise<string | undefined> {
    try {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      });
      return org?.name ?? undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * PUBLIC read for a GUEST donor's own donation, reached via the magic link
   * (no session — the token itself IS the credential). Looks up the link by
   * the HASH of the incoming token (never the raw token) and rejects with a
   * single, generic 404 whether the token is missing, malformed, unknown, or
   * expired — the three cases must never be distinguishable to a caller
   * probing tokens (same principle as `getReceiptForDonor`'s identity guard).
   * NOT single-use: a valid, unexpired token can be reused freely.
   */
  async getByAccessToken(token: string): Promise<GuestDonationAccess> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const link = await this.prisma.donationAccessLink.findUnique({ where: { tokenHash } });
    if (!link || link.expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('Enlace no válido o expirado.');
    }

    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_id(${link.donationId}::uuid)
    `);
    const row = rows[0];
    if (!row) {
      // The donation was deleted after the link was issued (shouldn't happen
      // in practice — FK is ON DELETE CASCADE) — same generic 404.
      throw new NotFoundException('Enlace no válido o expirado.');
    }

    const orgNames = await this.organizationNamesById([row.organization_id]);
    const donation = this.fromRow(row, orgNames.get(row.organization_id));

    let receipt: DonationReceipt | undefined;
    const receiptRows = await this.prisma.$queryRaw<ReceiptRow[]>(Prisma.sql`
      SELECT * FROM donation_receipt_by_donation(${row.id}::uuid)
    `);
    if (receiptRows[0]) {
      receipt = this.fromReceiptRow(receiptRows[0]);
    }

    const certificateRows = await this.prisma.$queryRaw<AccessCertificateRow[]>(Prisma.sql`
      SELECT * FROM donation_certificate_by_donation(${row.id}::uuid)
    `);
    const certificate = certificateRows[0]
      ? {
          ...this.fromAccessCertificateRow(certificateRows[0]),
          revokedAt: await this.reversedAt(row.id),
        }
      : undefined;

    return { donation, receipt, certificate };
  }

  private fromAccessCertificateRow(
    row: AccessCertificateRow,
  ): NonNullable<GuestDonationAccess['certificate']> {
    return {
      id: row.id,
      organizationId: row.organization_id,
      donationId: row.donation_id,
      code: row.code,
      organizationName: row.payload.organizationName,
      organizationNit: row.payload.organizationNit,
      donorName: row.payload.donorName,
      amount: row.payload.amount,
      currency: row.payload.currency as Donation['currency'],
      issuedAt: row.issued_at.toISOString(),
      contentHash: row.content_hash,
    };
  }

  /**
   * El concepto de una donación (a qué se destina) debe ser de la MISMA
   * organización que la recibe: la propia org, uno de sus animales o una de sus
   * campañas activas. Sin esto, una donación aprobada a la org A podía sumar al
   * progreso público de una campaña de la org B (`apply_campaign_funding` es
   * SECURITY DEFINER y salta la RLS). Se lee bajo el contexto de la org
   * beneficiaria, así un id de otra org simplemente no aparece.
   */
  private async assertConceptOfOrganization(
    organizationId: string,
    concept: PaymentConcept,
  ): Promise<void> {
    if (concept.kind === 'organization') {
      if (concept.id === organizationId) return;
    } else {
      const found = await this.prisma.withOrgContext(organizationId, (tx) =>
        concept.kind === 'campaign'
          ? tx.campaign.count({
              where: { id: concept.id, organizationId, status: CampaignStatus.Active },
            })
          : tx.animal.count({ where: { id: concept.id, organizationId } }),
      );
      if (found > 0) return;
    }
    throw new BadRequestException(
      concept.kind === 'campaign'
        ? 'Esta campaña no es de la organización o ya no recibe donaciones.'
        : 'El destino de la donación no corresponde a esta organización.',
    );
  }

  /**
   * Apply an approved campaign-concept donation to its campaign's raised amount
   * (T-057 enganche), reusing Sebastián's idempotent `CampaignFundingService` (a
   * repeated collectionId is a safe no-op there too). Best-effort: the donation is
   * ALREADY approved and its receipt ALREADY issued by this point, so a failure
   * here (e.g. the campaign was closed/cancelled between donation and webhook) is
   * audited and swallowed — it must never revert or fail the webhook response.
   */
  private async applyCampaignFunding(
    organizationId: string,
    donationId: string,
    collectionId: string,
  ): Promise<void> {
    try {
      await this.campaignFunding.applyApprovedCollection(collectionId);
    } catch (error) {
      this.logger.warn(
        `Campaign funding enganche failed for donation=${donationId} collectionId=${collectionId}: ${(error as Error).message}`,
      );
      await this.audit.record({
        organizationId,
        actorUserId: null,
        action: 'donation.campaign_funding_failed',
        entityType: 'donation',
        entityId: donationId,
        metadata: { collectionId, reason: (error as Error).message },
      });
    }
  }

  /** The beneficiary org's received donations with their receipts (RLS-scoped). */
  async listReceived(): Promise<DonationWithReceipt[]> {
    const organizationId = this.requireOrgId();
    const rows = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.donation.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        include: { receipt: true },
      }),
    );
    return rows.map((r) => this.fromModel(r));
  }

  /**
   * The beneficiary org (management roles) generates — or re-opens — the
   * certificate of one of ITS approved donations. See
   * `DonationCertificatesService.generateForOrganization`.
   */
  generateCertificate(actor: RequestUser, donationId: string): Promise<DonationCertificate> {
    return this.certificates.generateForOrganization({
      donationId,
      organizationId: this.requireOrgId(),
      actorUserId: actor.id,
    });
  }

  /**
   * The donor's own donations (cross-tenant via SECURITY DEFINER, by identity),
   * enriched with the beneficiary org's display name (S1-02) so Fabián's "mis
   * donaciones" inbox doesn't have to do N+1 requests or show a raw id.
   *
   * `donations_for_donor` returns `SETOF "donations"` (no join) because it lives
   * in an already-shipped migration and this task is query+contract only (no
   * migrations) — so the name is resolved with a second, batched lookup instead
   * of a join inside the function. `organizations` carries NO RLS policy of its
   * own (it is the tenant anchor, not tenant-scoped data — same trust boundary
   * the public-portal SECURITY DEFINER functions already rely on), so reading
   * it directly by id, cross-tenant, needs no `withOrgContext`.
   */
  async listMine(actor: RequestUser): Promise<Donation[]> {
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donations_for_donor(${actor.id}::uuid)
    `);
    const orgNames = await this.organizationNamesById(rows.map((r) => r.organization_id));
    return rows.map((r) => this.fromRow(r, orgNames.get(r.organization_id)));
  }

  /** ADR-PAG-003: the org's own Mercado Pago grant (server-only). */
  private async resolveMercadoPagoCollector(
    organizationId: string,
  ): Promise<MercadoPagoCollectorCredentials | undefined> {
    if (!this.mercadopagoConnections) return undefined;
    return this.mercadopagoConnections.resolveCollector(organizationId);
  }

  /**
   * PAY-003: a gateway event settles a donation only if it matches what we
   * recorded — same organization that owns the receiving account, same amount
   * and currency. A mismatch is audited and NEVER approved.
   */
  private async matchesExpectedPayment(
    event: NormalizedWebhookEvent,
    notifiedOrgId?: string,
    expectedReceiverAccountId?: string,
  ): Promise<boolean> {
    if (
      notifiedOrgId === undefined &&
      event.amountCharged === undefined &&
      event.currency === undefined
    ) {
      return true; // nothing reported to compare (fake driver)
    }
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_collection_id(${event.collectionId})
    `);
    const donation = rows[0];
    if (!donation) {
      return true; // unknown collection: `apply_donation_webhook` is a no-op
    }
    const mismatches: string[] = [];
    if (
      (notifiedOrgId !== undefined && donation.organization_id !== notifiedOrgId) ||
      (expectedReceiverAccountId !== undefined &&
        event.receiverAccountId !== expectedReceiverAccountId)
    ) {
      mismatches.push('receiver');
    }
    if (event.amountCharged !== undefined && event.amountCharged !== donation.amount_charged) {
      mismatches.push('amount');
    }
    if (event.currency !== undefined && event.currency !== donation.currency) {
      mismatches.push('currency');
    }
    if (mismatches.length === 0) {
      return true;
    }
    this.logger.warn(`Pago no coincide con la donación ${donation.id}: ${mismatches.join(', ')}`);
    await this.audit.record({
      organizationId: donation.organization_id,
      actorUserId: null,
      action: 'donation.payment_mismatch',
      entityType: 'donation',
      entityId: donation.id,
      metadata: { collectionId: event.collectionId, mismatches },
    });
    return false;
  }

  /**
   * PUBLIC "Quiero donar": every approved organization with a public portal,
   * ordered to reward diligence (see `rankDirectory`). Reads a bounded
   * SECURITY DEFINER function that only exposes already-public signals and
   * booleans — never an account id, a document file or a reviewer.
   */
  async getDonationDirectory(now: Date = new Date()): Promise<PublicDonationDirectory> {
    const rows = await this.prisma.$queryRaw<
      Array<{ data: { items: RawDirectoryOrganization[] } | null }>
    >(Prisma.sql`SELECT public_donation_directory(${DONATION_DIRECTORY_LIMIT}::int) AS data`);
    const raw = rows[0]?.data?.items ?? [];
    const mode = {
      mercadopago: this.mercadopago,
      requiresCollector: this.requiresCollector,
      informalDonations: this.informalDonations,
    };
    return { items: rankDirectory(raw.map((item) => toDirectoryOrganization(item, mode, now))) };
  }

  /**
   * PUBLIC: can this organization receive donations? Only an `approved`
   * organization can. With Mercado Pago it also needs its own connected
   * account; the fake driver (dev/test) needs none; `disabled` never can.
   * Exposes a boolean — never a connected account id.
   */
  async getOrganizationAvailability(
    organizationId: string,
  ): Promise<DonationOrganizationAvailability> {
    const eligibility = await this.collectionEligibility.donationEligibility(organizationId);
    if (!eligibility.allowed) {
      return { organizationId, canReceiveDonations: false };
    }
    const canReceiveDonations = this.mercadopago
      ? this.mercadopagoConnections
        ? await this.mercadopagoConnections.hasActiveConnection(organizationId)
        : false
      : !this.requiresCollector;
    return canReceiveDonations
      ? { organizationId, canReceiveDonations, recipientKind: eligibility.recipientKind }
      : { organizationId, canReceiveDonations };
  }

  /**
   * Controls for a donation to a NON-formalized organization (owner's
   * decision 2026-12-12): a campaign above the cap is for legal persons only,
   * and the month's approved (plus very recent pending) donations may not go
   * over `INFORMAL_DONATIONS_MONTHLY_CAP_COP`. The donor sees a calm message;
   * the organization is told about the cap on its own screens.
   */
  private async assertWithinInformalLimits(
    organizationId: string,
    concept: PaymentConcept,
    intendedAmount: number,
  ): Promise<void> {
    const cap = this.collectionEligibility.informalMonthlyCap;
    if (concept.kind === 'campaign') {
      const campaign = await this.prisma.withOrgContext(organizationId, (tx) =>
        tx.campaign.findFirst({
          where: { id: concept.id, organizationId },
          select: { goalAmount: true },
        }),
      );
      if (campaign && campaign.goalAmount > cap) {
        throw new ConflictException(
          'Esta campaña no recibe donaciones en línea: su meta es mayor a la que puede recaudar una organización no formalizada.',
        );
      }
    }
    const committed = await this.collectionEligibility.donationsThisMonth(organizationId);
    if (committed + intendedAmount > cap) {
      await this.audit.record({
        organizationId,
        actorUserId: null,
        action: 'donation.informal_cap_reached',
        entityType: 'organization',
        entityId: organizationId,
        metadata: { cap, committed, intendedAmount },
      });
      throw new ConflictException(
        'Esta organización ya recibió este mes el máximo de donaciones en línea permitido mientras no esté formalizada. Puedes apoyarla desde su portal o volver el próximo mes.',
      );
    }
  }

  private async organizationNamesById(ids: string[]): Promise<Map<string, string>> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) {
      return new Map();
    }
    const orgs = await this.prisma.organization.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true },
    });
    return new Map(orgs.map((org) => [org.id, org.name]));
  }

  /** The donor's receipt for THEIR OWN donation (cross-tenant, by identity). */
  async getReceiptForDonor(actor: RequestUser, donationId: string): Promise<DonationReceipt> {
    const rows = await this.prisma.$queryRaw<ReceiptRow[]>(Prisma.sql`
      SELECT * FROM donation_receipt_for_donor(${donationId}::uuid, ${actor.id}::uuid)
    `);
    const receipt = rows[0];
    if (!receipt) {
      throw new NotFoundException('Recibo no encontrado o no eres el donante.');
    }
    return this.fromReceiptRow(receipt);
  }

  /** A raw-query error caused by the `donations_collection_id_key` unique index. */
  private isCollectionConflict(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const meta = JSON.stringify(error.meta ?? {});
      return (
        error.code === 'P2002' ||
        meta.includes('donations_collection_id_key') ||
        meta.includes('23505')
      );
    }
    return false;
  }

  /** Cross-tenant idempotency read: a donation by (org, key), or null. */
  /** ¿Quien reintenta es el mismo donante de la donación ya creada con esa clave? */
  private isSameDonor(
    row: DonationRow,
    actor: RequestUser | undefined,
    input: CreateDonationInput,
  ): boolean {
    if (actor) return row.donor_user_id === actor.id;
    if (row.donor_user_id !== null) return false;
    // Un invitado se reconoce por su correo; sin correo no hay cómo y se responde 409.
    const norm = (email?: string | null) => (email ?? '').trim().toLowerCase();
    const email = norm(input.payer?.email);
    return email !== '' && norm(row.payer?.email) === email;
  }

  private async findByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<DonationRow | null> {
    const rows = await this.prisma.$queryRaw<DonationRow[]>(Prisma.sql`
      SELECT * FROM donation_by_idempotency(${organizationId}::uuid, ${idempotencyKey})
    `);
    return rows[0] ?? null;
  }

  private fromRow(row: DonationRow, organizationName?: string): Donation {
    return {
      id: row.id,
      organizationId: row.organization_id,
      organizationName,
      donorUserId: row.donor_user_id,
      concept: { kind: row.concept_kind as PaymentConcept['kind'], id: row.concept_id },
      intendedAmount: row.intended_amount,
      amountCharged: row.amount_charged,
      currency: row.currency as Donation['currency'],
      breakdown: row.breakdown,
      collectionId: row.collection_id,
      status: row.status as DonationStatus,
      payer: row.payer ?? undefined,
      anonymous: row.anonymous,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * The BENEFICIARY org's view of a received donation. When `anonymous` is
   * true, the donor's identity is masked from the ORG (never from AdoptaFácil
   * itself — nothing here changes what is persisted, only what this endpoint
   * returns): both `payer` and `receipt.donor` are omitted, everything else
   * (amount/date/status/breakdown) stays intact.
   */
  private fromModel(row: DonationModel): DonationWithReceipt {
    const anonymous = row.anonymous;
    const receipt = row.receipt ? this.fromReceiptModel(row.receipt) : undefined;
    return {
      id: row.id,
      organizationId: row.organizationId,
      donorUserId: row.donorUserId,
      concept: { kind: row.conceptKind as PaymentConcept['kind'], id: row.conceptId },
      intendedAmount: row.intendedAmount,
      amountCharged: row.amountCharged,
      currency: row.currency as Donation['currency'],
      breakdown: row.breakdown as unknown as PaymentBreakdown,
      collectionId: row.collectionId,
      status: row.status as DonationStatus,
      payer: anonymous ? undefined : ((row.payer as unknown as DonationDonor | null) ?? undefined),
      anonymous,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      receipt: receipt && anonymous ? { ...receipt, donor: {} } : receipt,
    };
  }

  private fromReceiptModel(row: ReceiptModel): DonationReceipt {
    return {
      id: row.id,
      organizationId: row.organizationId,
      donationId: row.donationId,
      dedupKey: row.dedupKey,
      donor: row.donor as unknown as DonationDonor,
      intendedAmount: row.intendedAmount,
      breakdown: row.breakdown as unknown as PaymentBreakdown,
      issuedAt: row.issuedAt.toISOString(),
    };
  }

  private fromReceiptRow(row: ReceiptRow): DonationReceipt {
    return {
      id: row.id,
      organizationId: row.organization_id,
      donationId: row.donation_id,
      dedupKey: row.dedup_key,
      donor: row.donor,
      intendedAmount: row.intended_amount,
      breakdown: row.breakdown,
      issuedAt: row.issued_at.toISOString(),
    };
  }
}
