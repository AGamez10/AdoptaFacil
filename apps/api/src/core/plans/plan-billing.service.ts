import { Prisma } from '@prisma/client';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LEGAL_CONTROLLER,
  PLAN_CATALOG,
  Role,
  isPlanDowngrade,
  mercadoPagoPreapprovalStatus,
  planHighlights,
  parsePlanSubscriptionReference,
  planSubscriptionReference,
  priceWithIva,
  type AssignOrganizationPlanInput,
  type OrganizationSubscription,
  type PlanCheckoutState,
  type PlanCheckoutStatusView,
  type PlanCheckoutView,
  type PlanKey,
  type WebhookVerificationContext,
} from '@adoptafacil/contracts';
import type { Env } from '../../config/env.validation';
import { AuditService } from '../audit/audit.service';
import type { RequestUser } from '../auth/auth.types';
import {
  MercadoPagoBillingClient,
  type MercadoPagoPreapproval,
} from '../payments/mercadopago-billing.client';
import {
  assertMercadoPagoSignature,
  mercadoPagoNotificationDataId,
  mercadoPagoNotificationType,
} from '../payments/mercadopago-payment.adapter';
import { NOTIFICATION_PORT, type NotificationPort } from '../notifications/notification.port';
import { PrismaService } from '../../prisma/prisma.service';
import { PlansService } from './plans.service';

type PaidPlan = Exclude<PlanKey, 'free'>;

/** Monthly amount (COP, IVA included) after the founding discount. Pure. */
export function planMonthlyAmount(plan: PaidPlan, discountPercent: number): number {
  const base = PLAN_CATALOG[plan].monthlyPriceCop;
  const discount = Math.min(Math.max(discountPercent, 0), 100);
  return priceWithIva(Math.round((base * (100 - discount)) / 100));
}

/** One calendar month after `from` (UTC). Pure. */
export function addOneMonth(from: Date): Date {
  const d = new Date(from.getTime());
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/**
 * Mercado Pago preapproval status + whether OUR row is already active with it
 * → what the organization sees after paying. Pure.
 */
export function planCheckoutState(
  mpStatus: string | null | undefined,
  activeHere: boolean,
): PlanCheckoutState {
  if (activeHere) return 'active';
  switch (mpStatus) {
    case 'authorized':
      return 'processing';
    case 'paused':
      return 'rejected';
    case 'cancelled':
      return 'canceled';
    default:
      return 'pending';
  }
}

export interface PlanWebhookOutcome {
  applied: boolean;
}

interface AppliedPreapproval extends PlanWebhookOutcome {
  /** Mercado Pago subscription this one replaced (upgrade/downgrade): it is
   *  cancelled AFTER the commit so the organization is never charged twice. */
  replacedPreapprovalId?: string;
  /** Other Mercado Pago subscriptions to stop after the commit (the recurring
   *  charge of a plan whose downgrade was just scheduled, or a schedule that a
   *  newer choice replaced). */
  alsoCancel?: string[];
  /** Set when this notification turned a paid plan ON (new plan, new
   *  subscription or back from past due): the owners get a confirmation. */
  activated?: { organizationId: string; plan: PaidPlan; paidThrough: Date | null; key: string };
  /** The organization and plan an approved charge was applied to (for its receipt). */
  charged?: { organizationId: string; plan: PaidPlan; paidThrough: Date | null };
}

/** An approved Mercado Pago charge of a plan, as the receipt shows it. */
export interface PlanChargeReceipt {
  chargeId: string;
  amountCop: number;
  chargedAt: Date;
}

/** Fecha corta en hora de Colombia ("23 de noviembre de 2026"). Pura. */
function bogotaDate(date: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/** Línea del IVA del comprobante, según el RUT del titular. Pura. */
export function planReceiptVatLine(
  vatResponsible = LEGAL_CONTROLLER.vatResponsible === true,
): string {
  return vatResponsible
    ? 'Valor con IVA incluido.'
    : 'Sin IVA: el titular no es responsable de IVA según su RUT.';
}

/** Lo que el correo de activación dice que quedó habilitado. Puro. */
export function planActivatedBenefits(plan: PaidPlan): string {
  return planHighlights(plan)
    .filter((item) => item.available)
    .map((item) => `• ${item.text}`)
    .join('\n');
}

/**
 * ADR-PAG-003 — AdoptaFácil charges its plans with ITS OWN Mercado Pago
 * account (monthly subscription / preapproval). This is AdoptaFácil's revenue
 * for the software: it never touches a donation, and an organization's own
 * Mercado Pago grant is never used here.
 *
 * Flow: Owner/Administrator starts a checkout → Mercado Pago asks the payer to
 * authorize the monthly charge → signed notifications (`subscription_preapproval`
 * and `subscription_authorized_payment`) → read back with the PLATFORM token →
 * the org's subscription row is activated/extended ONLY by an approved charge,
 * and cancelled/paused by the preapproval status; audited.
 * Idempotent: every write is derived from Mercado Pago's own dates, so a
 * repeated notification yields the same row.
 */
/** Charge statuses that give the money back (run-final B1). */
const REVERSED_CHARGE = new Set(['refunded', 'charged_back', 'cancelled']);

@Injectable()
export class PlanBillingService {
  private readonly logger = new Logger('PlanBilling');
  private readonly webBaseUrl: string;
  private readonly webhookSecret: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly billing: MercadoPagoBillingClient,
    private readonly plans: PlansService,
    config: ConfigService<Env, true>,
    @Inject(NOTIFICATION_PORT) private readonly notifications: NotificationPort,
  ) {
    this.webBaseUrl = (config.get('WEB_BASE_URL', { infer: true }) as string).replace(/\/+$/, '');
    this.webhookSecret = config.get('MERCADOPAGO_WEBHOOK_SECRET', { infer: true }) as
      string | undefined;
    if (this.billing.isConfigured()) {
      if (!this.webBaseUrl.startsWith('https://')) {
        this.logger.warn(
          `WEB_BASE_URL (${this.webBaseUrl}) is not https: Mercado Pago may refuse the plan ` +
            'subscription (its back_url must be a public https URL; use your tunnel).',
        );
      }
      if (!this.webhookSecret) {
        this.logger.warn(
          'MERCADOPAGO_WEBHOOK_SECRET is not set: plan notifications will not be accepted.',
        );
      }
    }
  }

  /**
   * Whether a plan can be paid online right now: plans are enforced, the
   * platform token is set AND the webhook secret is set. Without the secret
   * Mercado Pago would charge but the plan would never activate (every
   * notification is refused), so the button is not even offered.
   */
  onlineBillingAvailable(): boolean {
    return this.plans.enforced && this.billing.isConfigured() && Boolean(this.webhookSecret);
  }

  /** `POST /org/plan/checkout` (Owner/Administrator of the caller's org). */
  async startCheckout(
    actor: RequestUser,
    plan: PaidPlan,
    payerEmailOverride?: string,
  ): Promise<PlanCheckoutView> {
    // While PLAN_ENFORCEMENT is off every organization already has Pro for
    // free: charging for it would bill for something it already has.
    if (!this.plans.enforced) {
      throw new ConflictException(
        'Durante el piloto todas las funciones son gratis: no hay nada que pagar todavía.',
      );
    }
    if (!this.billing.isConfigured() || !this.webhookSecret) {
      throw new ServiceUnavailableException(
        'El pago de planes en línea todavía no está disponible. Escríbenos y lo activamos a mano.',
      );
    }
    const organizationId = actor.organizationId;
    if (!organizationId) throw new ForbiddenException('Missing tenant context');
    const payerEmail = payerEmailOverride ?? actor.email;
    if (!payerEmail) {
      throw new BadRequestException('Tu cuenta necesita un correo para pagar el plan.');
    }
    const current = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationSubscription.findUnique({
        where: { organizationId },
        select: {
          discountPercent: true,
          plan: true,
          status: true,
          currentPeriodEnd: true,
          scheduledPlan: true,
        },
      }),
    );
    // Paying again for the plan that is already active and paid would open a
    // second monthly charge for the same thing. A plan that is past due or
    // cancelled can be paid again (the new subscription replaces the old one).
    if (
      current?.plan === plan &&
      current.status === 'active' &&
      (!current.currentPeriodEnd || current.currentPeriodEnd.getTime() > Date.now())
    ) {
      throw new ConflictException('Tu organización ya tiene este plan activo.');
    }
    if (current?.scheduledPlan === plan) {
      throw new ConflictException(
        `Ya programaste el cambio al plan ${PLAN_CATALOG[plan].name}: empieza cuando termine lo que pagaste.`,
      );
    }
    // Bajar de plan (p. ej. Pro → Crece) con un periodo ya pagado (decisión del
    // dueño, 2026-11-21): el plan pagado sigue hasta el final y el nuevo empieza
    // ese día; Mercado Pago hace el primer cobro en esa fecha, no hoy.
    const effective = await this.plans.effectivePlan(organizationId);
    const startDate =
      current?.currentPeriodEnd &&
      current.currentPeriodEnd.getTime() > Date.now() + 60 * 60 * 1000 &&
      effective !== 'free' &&
      isPlanDowngrade(effective, plan)
        ? current.currentPeriodEnd
        : undefined;
    const monthlyAmountCop = planMonthlyAmount(plan, current?.discountPercent ?? 0);
    const reference = planSubscriptionReference(organizationId, plan);
    let created: { id: string; checkoutUrl: string };
    try {
      created = await this.billing.createMonthlySubscription({
        reason: `AdoptaFácil · Plan ${PLAN_CATALOG[plan].name} (mensual)`,
        externalReference: reference,
        payerEmail,
        amountCop: monthlyAmountCop,
        backUrl: `${this.webBaseUrl}/organizacion/plan?pago=mercadopago`,
        // A new checkout per click; Mercado Pago dedups only true retries.
        idempotencyKey: `${reference}:${Date.now()}`,
        ...(startDate ? { startDate } : {}),
      });
    } catch (error) {
      // The reason (Mercado Pago's own message) goes to the log; the person
      // only sees that the payment could not be opened.
      this.logger.error(`Plan checkout for org ${organizationId}: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'No pudimos abrir el pago en Mercado Pago. Intenta de nuevo en unos minutos.',
      );
    }
    const { id, checkoutUrl } = created;
    await this.audit.record({
      organizationId,
      actorUserId: actor.id,
      action: 'organization.plan_checkout_started',
      entityType: 'organization_subscription',
      entityId: organizationId,
      metadata: { plan, monthlyAmountCop, provider: 'mercadopago', preapprovalId: id },
    });
    return { plan, monthlyAmountCop, checkoutUrl };
  }

  /**
   * `GET /org/plan/checkout/status?preapproval_id=` (Owner/Administrator):
   * where the payment stands when the payer comes back from Mercado Pago.
   * Read back with the PLATFORM token; a subscription of another organization
   * answers 404 (never says it exists).
   */
  async checkoutStatus(actor: RequestUser, preapprovalId: string): Promise<PlanCheckoutStatusView> {
    const organizationId = actor.organizationId;
    if (!organizationId) throw new ForbiddenException('Missing tenant context');
    if (!this.billing.isConfigured()) throw new NotFoundException();
    let preapproval: MercadoPagoPreapproval;
    try {
      preapproval = await this.billing.getPreapproval(preapprovalId);
    } catch (error) {
      this.logger.warn(`Plan checkout status ${preapprovalId}: ${(error as Error).message}`);
      throw new NotFoundException('No encontramos ese pago.');
    }
    const ref = parsePlanSubscriptionReference(preapproval.externalReference);
    if (!ref || ref.organizationId !== organizationId.toLowerCase()) {
      throw new NotFoundException('No encontramos ese pago.');
    }
    const row = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationSubscription.findUnique({
        where: { organizationId },
        select: {
          provider: true,
          providerReference: true,
          status: true,
          scheduledProviderReference: true,
          currentPeriodEnd: true,
        },
      }),
    );
    if (row?.scheduledProviderReference === preapproval.id && preapproval.status === 'authorized') {
      return {
        state: 'scheduled',
        plan: ref.plan,
        startsAt: row.currentPeriodEnd?.toISOString() ?? null,
      };
    }
    const activeHere =
      row?.provider === 'mercadopago' &&
      row.providerReference === preapproval.id &&
      row.status === 'active';
    return { state: planCheckoutState(preapproval.status, activeHere), plan: ref.plan };
  }

  /**
   * `POST /billing/webhooks/mercadopago` (PUBLIC). Verifies `x-signature`,
   * reads the resource back with the PLATFORM token and applies it. Anything
   * that is not a subscription notification is acknowledged without effect.
   * Throws (→ 403) on a bad signature or a failed read-back.
   */
  async applyWebhook(
    payload: unknown,
    signature: string,
    context: WebhookVerificationContext = {},
  ): Promise<PlanWebhookOutcome> {
    if (!this.billing.isConfigured()) {
      throw new NotFoundException();
    }
    const type = mercadoPagoNotificationType(payload, context.query);
    if (type !== 'subscription_preapproval' && type !== 'subscription_authorized_payment') {
      return { applied: false };
    }
    const dataId = mercadoPagoNotificationDataId(payload, context.query);
    assertMercadoPagoSignature(
      this.webhookSecret,
      signature,
      context.headers?.['x-request-id'],
      dataId,
    );

    if (type === 'subscription_preapproval') {
      const preapproval = await this.billing.getPreapproval(dataId as string);
      return this.afterApply(await this.applyPreapproval(preapproval, null));
    }
    const charge = await this.billing.getAuthorizedPayment(dataId as string);
    if (charge.preapprovalId && charge.paymentStatus === 'rejected') {
      return this.markPastDue(charge.preapprovalId, charge.id);
    }
    // Auditoría run-final B1: a refunded or charged-back charge takes back
    // the period it paid.
    if (charge.preapprovalId && REVERSED_CHARGE.has(charge.paymentStatus ?? '')) {
      return this.reverseCharge(
        charge.preapprovalId,
        charge.id,
        charge.paymentStatus as string,
        charge.chargedAt,
      );
    }
    if (!charge.preapprovalId || charge.paymentStatus !== 'approved' || !charge.chargedAt) {
      return { applied: false };
    }
    const preapproval = await this.billing.getPreapproval(charge.preapprovalId);
    if (charge.amount !== preapproval.amount || charge.currency !== 'COP') {
      this.logger.warn(`Plan charge ${charge.id} does not match its subscription`);
      return { applied: false };
    }
    // Auditoría run-final B2: a redelivered or late charge of a subscription
    // that was cancelled (by the organization or by a platform decision, both
    // cancel it at Mercado Pago first) never turns the plan back on. The
    // charge stays in the log for a refund review.
    if (preapproval.status !== 'authorized') {
      await this.recordStaleCharge(preapproval, charge.id, 'preapproval_not_authorized');
      return { applied: false };
    }
    return this.afterApply(
      await this.applyPreapproval(preapproval, addOneMonth(charge.chargedAt), charge.id),
      { chargeId: charge.id, amountCop: charge.amount, chargedAt: charge.chargedAt },
    );
  }

  /** Cancels, after the commit, the subscription a new one replaced. */
  private async afterApply(
    outcome: AppliedPreapproval,
    receipt?: PlanChargeReceipt,
  ): Promise<PlanWebhookOutcome> {
    if (outcome.replacedPreapprovalId) {
      await this.cancelAtGateway(outcome.replacedPreapprovalId, 'replaced');
    }
    for (const id of outcome.alsoCancel ?? []) {
      await this.cancelAtGateway(id, 'scheduled change');
    }
    if (outcome.activated) {
      await this.notifyActivated(outcome.activated);
    }
    if (receipt && outcome.charged) {
      await this.sendReceipt(outcome.charged, receipt);
    }
    return { applied: outcome.applied };
  }

  /** Correos de los Propietarios de la organización y su nombre. */
  private ownersOf(organizationId: string): Promise<{ name: string; emails: string[] }> {
    return this.prisma.withOrgContext(organizationId, async (tx) => {
      const [org, owners] = await Promise.all([
        tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
        tx.userRole.findMany({
          where: { organizationId, role: Role.Owner },
          select: { userId: true },
        }),
      ]);
      const users = await tx.user.findMany({
        where: { id: { in: owners.map((o) => o.userId) } },
        select: { email: true },
      });
      return {
        name: org?.name ?? 'tu organización',
        emails: users.map((u) => u.email).filter(Boolean),
      };
    });
  }

  /**
   * Condiciones para organizaciones §5.3: un comprobante de CADA cobro del plan
   * (el primero y cada renovación), con la identificación tributaria del
   * titular. No es factura electrónica: esa la expide el contador cuando la ley
   * la exija. Best-effort: un fallo se registra y nunca deshace el cobro.
   */
  private async sendReceipt(
    charged: NonNullable<AppliedPreapproval['charged']>,
    receipt: PlanChargeReceipt,
  ): Promise<void> {
    try {
      const { organizationId, plan, paidThrough } = charged;
      const found = await this.ownersOf(organizationId);
      const planName = PLAN_CATALOG[plan].name;
      const amount = new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0,
      }).format(receipt.amountCop);
      const until = paidThrough ? bogotaDate(paidThrough) : 'que la plataforma lo indique';
      const vat = planReceiptVatLine();
      const titular = `${LEGAL_CONTROLLER.name} (NIT ${LEGAL_CONTROLLER.nit})`;
      const link = `${this.webBaseUrl}/organizacion/plan`;
      for (const to of found.emails) {
        await this.notifications.send({
          to,
          subject: `Comprobante de pago de tu plan ${planName}`,
          body:
            `Comprobante de pago del plan ${planName} de AdoptaFácil para ${found.name}.\n\n` +
            `Valor: ${amount}. ${vat}\nFecha del cobro: ${bogotaDate(receipt.chargedAt)}.\n` +
            `Periodo pagado hasta: ${until}.\nReferencia de Mercado Pago: ${receipt.chargeId}.\n` +
            `Cobra: ${titular}, ${LEGAL_CONTROLLER.address}.\n\n` +
            `Este correo es tu comprobante de pago; no es factura electrónica. Ver tu plan: ${link}`,
          template: {
            event: 'plan.charged',
            data: {
              organizacion: found.name,
              plan: planName,
              monto: receipt.amountCop,
              iva: vat,
              fecha: receipt.chargedAt.toISOString(),
              vence: paidThrough ? paidThrough.toISOString() : null,
              referencia: receipt.chargeId,
              titular,
              direccion_titular: LEGAL_CONTROLLER.address,
              enlace: link,
            },
            organizationName: found.name,
          },
          idempotencyKey: `plan.charged:${receipt.chargeId}:${to}`,
        });
      }
    } catch (error) {
      this.logger.warn(`Plan receipt email skipped: ${(error as Error).message}`);
    }
  }

  /**
   * Best-effort: tells the organization's Owners that the plan is on and what
   * it unlocked. A failure is logged and never undoes the activation.
   */
  private async notifyActivated(input: NonNullable<AppliedPreapproval['activated']>) {
    try {
      const { organizationId, plan, paidThrough, key } = input;
      const found = await this.ownersOf(organizationId);
      const planName = PLAN_CATALOG[plan].name;
      const benefits = planActivatedBenefits(plan);
      const link = `${this.webBaseUrl}/organizacion/plan`;
      const until = paidThrough ? bogotaDate(paidThrough) : 'que la plataforma lo indique';
      for (const to of found.emails) {
        await this.notifications.send({
          to,
          subject: `Tu plan ${planName} ya está activo`,
          body:
            `Hola, equipo de ${found.name}:\n\nRecibimos el pago y tu plan ${planName} ya está activo. ` +
            `Desde ahora tienes habilitado:\n\n${benefits}\n\nTu periodo pagado va hasta el ${until}. ` +
            `Ver tu plan: ${link}`,
          template: {
            event: 'plan.activated',
            data: {
              organizacion: found.name,
              plan: planName,
              vence: paidThrough ? paidThrough.toISOString() : null,
              beneficios: benefits,
              enlace: link,
            },
            organizationName: found.name,
          },
          idempotencyKey: `plan.activated:${organizationId}:${key}:${to}`,
        });
      }
    } catch (error) {
      this.logger.warn(`Plan activation email skipped: ${(error as Error).message}`);
    }
  }

  /**
   * Best-effort: stop Mercado Pago from charging `preapprovalId`. A failure is
   * logged (never the token) and does not undo the change already saved; the
   * team sees it in the log and cancels it from the Mercado Pago panel.
   */
  private async cancelAtGateway(preapprovalId: string, reason: string): Promise<boolean> {
    try {
      await this.billing.cancelPreapproval(preapprovalId);
      return true;
    } catch (error) {
      this.logger.error(
        `Could not cancel Mercado Pago preapproval ${preapprovalId} (${reason}): ${(error as Error).message}`,
      );
      return false;
    }
  }

  /** Leaves a charge that must not apply in the log, for a refund review. */
  private async recordStaleCharge(
    preapproval: MercadoPagoPreapproval,
    chargeId: string,
    reason: string,
  ): Promise<void> {
    const ref = parsePlanSubscriptionReference(preapproval.externalReference);
    if (!ref) return;
    await this.prisma.withOrgContext(ref.organizationId, (tx) =>
      this.audit.recordWithTx(tx, {
        organizationId: ref.organizationId,
        actorUserId: null,
        action: 'organization.plan_stale_charge',
        entityType: 'organization_subscription',
        entityId: ref.organizationId,
        metadata: {
          preapprovalId: preapproval.id,
          chargeId,
          amountCop: preapproval.amount,
          reason,
        },
      }),
    );
    this.logger.warn(`Plan charge ${chargeId} not applied (${reason}): review a refund`);
  }

  /**
   * Auditoría run-final B1: Mercado Pago reversed (refund or chargeback) a
   * charge of the organization's CURRENT subscription. The period that charge
   * paid is taken back (the plan ends at the charge date). A refund leaves the
   * subscription `past_due` (Mercado Pago keeps charging monthly; the usual
   * grace days apply); a chargeback cancels it, also at Mercado Pago. Once per
   * charge, always audited.
   */
  private async reverseCharge(
    preapprovalId: string,
    chargeId: string,
    paymentStatus: string,
    chargedAt: Date | null,
  ): Promise<PlanWebhookOutcome> {
    const preapproval = await this.billing.getPreapproval(preapprovalId);
    const ref = parsePlanSubscriptionReference(preapproval.externalReference);
    if (!ref) return { applied: false };
    const chargeback = paymentStatus === 'charged_back';
    const outcome = await this.prisma.withOrgContext(ref.organizationId, async (tx) => {
      const lockKey = `plan.billing:${ref.organizationId}`;
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
      const already = await tx.auditLog.count({
        where: {
          organizationId: ref.organizationId,
          action: 'organization.plan_payment_reversed',
          metadata: { path: ['chargeId'], equals: chargeId },
        },
      });
      if (already > 0) return { applied: false, cancel: false };
      const previous = await tx.organizationSubscription.findUnique({
        where: { organizationId: ref.organizationId },
      });
      const current =
        previous?.provider === 'mercadopago' && previous.providerReference === preapproval.id;
      if (current && previous) {
        const end =
          chargedAt && previous.currentPeriodEnd && previous.currentPeriodEnd > chargedAt
            ? chargedAt
            : previous.currentPeriodEnd;
        await tx.organizationSubscription.update({
          where: { organizationId: ref.organizationId },
          data: {
            currentPeriodEnd: end,
            status: chargeback ? 'canceled' : 'past_due',
          },
        });
      }
      await this.audit.recordWithTx(tx, {
        organizationId: ref.organizationId,
        actorUserId: null,
        action: 'organization.plan_payment_reversed',
        entityType: 'organization_subscription',
        entityId: previous?.id ?? ref.organizationId,
        metadata: {
          preapprovalId: preapproval.id,
          chargeId,
          paymentStatus,
          currentSubscription: current,
          plan: previous?.plan ?? null,
        },
      });
      return { applied: current, cancel: chargeback && current };
    });
    if (outcome.cancel) await this.cancelAtGateway(preapproval.id, 'chargeback');
    return { applied: outcome.applied };
  }

  /**
   * A monthly charge was rejected: the subscription it belongs to becomes
   * `past_due`. The plan keeps working for the grace days after the paid
   * period (Mercado Pago retries the charge meanwhile); an approved retry makes
   * it `active` again.
   */
  private async markPastDue(preapprovalId: string, chargeId: string): Promise<PlanWebhookOutcome> {
    const preapproval = await this.billing.getPreapproval(preapprovalId);
    const ref = parsePlanSubscriptionReference(preapproval.externalReference);
    if (!ref) return { applied: false };
    return this.prisma.withOrgContext(ref.organizationId, async (tx) => {
      const previous = await tx.organizationSubscription.findUnique({
        where: { organizationId: ref.organizationId },
      });
      if (
        !previous ||
        previous.provider !== 'mercadopago' ||
        previous.providerReference !== preapproval.id ||
        previous.status !== 'active'
      ) {
        return { applied: false };
      }
      const row = await tx.organizationSubscription.update({
        where: { organizationId: ref.organizationId },
        data: { status: 'past_due' },
      });
      await this.audit.recordWithTx(tx, {
        organizationId: ref.organizationId,
        actorUserId: null,
        action: 'organization.plan_payment_failed',
        entityType: 'organization_subscription',
        entityId: row.id,
        metadata: { preapprovalId: preapproval.id, chargeId, plan: row.plan },
      });
      return { applied: true };
    });
  }

  /**
   * `POST /org/plan/cancel` (Owner/Administrator): the organization stops
   * paying. Mercado Pago stops the monthly charge and the plan keeps working
   * until the end of the period already paid, then falls back to Gratis. Its
   * data is never deleted.
   */
  async cancelOwn(actor: RequestUser): Promise<OrganizationSubscription> {
    const organizationId = actor.organizationId;
    if (!organizationId) throw new ForbiddenException('Missing tenant context');
    const current = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationSubscription.findUnique({ where: { organizationId } }),
    );
    const scheduled = current?.scheduledProviderReference ?? null;
    if (!current || current.plan === 'free' || (current.status === 'canceled' && !scheduled)) {
      throw new ConflictException('Tu organización no tiene un plan de pago activo.');
    }
    if (scheduled) {
      // También se detiene el plan programado: no empieza ni cobra.
      try {
        await this.billing.cancelPreapproval(scheduled);
      } catch (error) {
        this.logger.error(
          `Scheduled plan cancel failed at Mercado Pago: ${(error as Error).message}`,
        );
        throw new ServiceUnavailableException(
          'No pudimos cancelar el cobro en Mercado Pago. Intenta de nuevo en unos minutos.',
        );
      }
    }
    if (
      current.provider === 'mercadopago' &&
      current.providerReference &&
      current.status !== 'canceled'
    ) {
      // Primero se detiene el cobro: si Mercado Pago falla no marcamos nada
      // como cancelado (la organización vería "cancelado" y le seguirían cobrando).
      try {
        await this.billing.cancelPreapproval(current.providerReference);
      } catch (error) {
        this.logger.error(`Plan cancel failed at Mercado Pago: ${(error as Error).message}`);
        throw new ServiceUnavailableException(
          'No pudimos cancelar el cobro en Mercado Pago. Intenta de nuevo en unos minutos.',
        );
      }
    }
    return this.prisma.withOrgContext(organizationId, async (tx) => {
      const row = await tx.organizationSubscription.update({
        where: { organizationId },
        data: { status: 'canceled', scheduledPlan: null, scheduledProviderReference: null },
      });
      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: actor.id,
        action: 'organization.plan_canceled',
        entityType: 'organization_subscription',
        entityId: row.id,
        metadata: {
          plan: row.plan,
          provider: row.provider,
          paidThrough: row.currentPeriodEnd?.toISOString() ?? null,
        },
      });
      return {
        organizationId: row.organizationId,
        plan: row.plan as PlanKey,
        status: 'canceled',
        currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
        provider: row.provider as OrganizationSubscription['provider'],
        providerReference: row.providerReference,
        discountPercent: row.discountPercent,
        updatedAt: row.updatedAt.toISOString(),
        scheduledPlan: null,
      };
    });
  }

  /**
   * `PUT /platform/organizations/:id/plan`: the platform sets the plan by hand.
   * If the organization was paying with Mercado Pago, that recurring charge is
   * cancelled first (the plan is now `manual`), so it is never charged twice.
   */
  async platformAssign(
    actorUserId: string,
    organizationId: string,
    input: AssignOrganizationPlanInput,
  ): Promise<OrganizationSubscription> {
    const view = await this.plans.platformGet(organizationId);
    const previous = view.subscription;
    const scheduled = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.organizationSubscription.findUnique({
        where: { organizationId },
        select: { scheduledProviderReference: true },
      }),
    );
    if (scheduled?.scheduledProviderReference) {
      try {
        await this.billing.cancelPreapproval(scheduled.scheduledProviderReference);
      } catch (error) {
        this.logger.error(`Platform plan change: cancel failed (${(error as Error).message})`);
        throw new ServiceUnavailableException(
          'No se pudo cancelar el cobro de Mercado Pago de esta organización; no se cambió el plan.',
        );
      }
    }
    if (
      previous?.provider === 'mercadopago' &&
      previous.providerReference &&
      previous.status !== 'canceled'
    ) {
      try {
        await this.billing.cancelPreapproval(previous.providerReference);
      } catch (error) {
        this.logger.error(`Platform plan change: cancel failed (${(error as Error).message})`);
        throw new ServiceUnavailableException(
          'No se pudo cancelar el cobro de Mercado Pago de esta organización; no se cambió el plan.',
        );
      }
    }
    const saved = await this.plans.assign(actorUserId, organizationId, input);
    const turnedOn =
      saved.plan !== 'free' &&
      saved.status === 'active' &&
      (previous?.plan !== saved.plan || previous.status !== 'active');
    if (turnedOn) {
      await this.notifyActivated({
        organizationId,
        plan: saved.plan as PaidPlan,
        paidThrough: saved.currentPeriodEnd ? new Date(saved.currentPeriodEnd) : null,
        key: `manual:${saved.plan}:${saved.currentPeriodEnd ?? 'open'}`,
      });
    }
    return saved;
  }

  /**
   * The payer authorized a CHEAPER plan while a higher one is paid until a
   * future date (decisión del dueño, 2026-11-21): the higher plan keeps
   * working until the end of what was paid, and the new one starts that day
   * with its first charge. The old recurring charge is stopped (status
   * `canceled`, no grace) so the organization is never charged twice. Any
   * other authorization without a charge changes nothing (#92).
   */
  private async scheduleDowngrade(
    tx: Prisma.TransactionClient,
    ref: { organizationId: string; plan: PaidPlan },
    preapproval: MercadoPagoPreapproval,
    previous: {
      id: string;
      plan: string;
      status: string;
      provider: string;
      providerReference: string | null;
      currentPeriodEnd: Date | null;
      scheduledProviderReference: string | null;
    } | null,
  ): Promise<AppliedPreapproval> {
    const now = Date.now();
    if (
      !previous ||
      previous.plan === 'free' ||
      previous.providerReference === preapproval.id ||
      previous.scheduledProviderReference === preapproval.id ||
      !previous.currentPeriodEnd ||
      previous.currentPeriodEnd.getTime() <= now ||
      !isPlanDowngrade(previous.plan as PlanKey, ref.plan)
    ) {
      return { applied: false };
    }
    const stopRecurring =
      previous.provider === 'mercadopago' &&
      previous.providerReference &&
      previous.status !== 'canceled'
        ? previous.providerReference
        : undefined;
    await tx.organizationSubscription.update({
      where: { organizationId: ref.organizationId },
      data: {
        scheduledPlan: ref.plan,
        scheduledProviderReference: preapproval.id,
        ...(stopRecurring ? { status: 'canceled' } : {}),
      },
    });
    await this.audit.recordWithTx(tx, {
      organizationId: ref.organizationId,
      actorUserId: null,
      action: 'organization.plan_downgrade_scheduled',
      entityType: 'organization_subscription',
      entityId: previous.id,
      metadata: {
        fromPlan: previous.plan,
        plan: ref.plan,
        startsAt: previous.currentPeriodEnd.toISOString(),
        preapprovalId: preapproval.id,
      },
    });
    const alsoCancel = [stopRecurring, previous.scheduledProviderReference].filter(
      (id): id is string => Boolean(id),
    );
    return { applied: true, ...(alsoCancel.length ? { alsoCancel } : {}) };
  }

  /**
   * Apply a read-back preapproval. `paidThrough` = end of the period a
   * confirmed charge covers (only for `subscription_authorized_payment`).
   */
  private async applyPreapproval(
    preapproval: MercadoPagoPreapproval,
    paidThrough: Date | null,
    chargeId: string | null = null,
  ): Promise<AppliedPreapproval> {
    const ref = parsePlanSubscriptionReference(preapproval.externalReference);
    if (!ref) {
      this.logger.warn(`Preapproval ${preapproval.id} is not an AdoptaFácil plan`);
      return { applied: false };
    }
    const status = paidThrough ? 'active' : mercadoPagoPreapprovalStatus(preapproval.status);
    if (!status) return { applied: false };

    const org = await this.prisma.organization.findUnique({
      where: { id: ref.organizationId },
      select: { id: true },
    });
    if (!org) return { applied: false };

    return this.prisma.withOrgContext(ref.organizationId, async (tx) => {
      // One notification at a time per organization: a charge, a cancellation
      // and a renewal arriving together each see the row the previous one left.
      const lockKey = `plan.billing:${ref.organizationId}`;
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
      const previous = await tx.organizationSubscription.findUnique({
        where: { organizationId: ref.organizationId },
      });
      const expected = planMonthlyAmount(ref.plan, previous?.discountPercent ?? 0);
      const monthly = preapproval.frequency === 1 && preapproval.frequencyType === 'months';
      if (preapproval.amount !== expected || preapproval.currency !== 'COP' || !monthly) {
        await this.audit.recordWithTx(tx, {
          organizationId: ref.organizationId,
          actorUserId: null,
          action: 'organization.plan_payment_mismatch',
          entityType: 'organization_subscription',
          entityId: ref.organizationId,
          metadata: { preapprovalId: preapproval.id, plan: ref.plan, expected },
        });
        return { applied: false };
      }
      // An authorized subscription is a promise, not a payment: the plan is
      // activated (and extended) only by an APPROVED charge
      // (`subscription_authorized_payment`). If the first charge fails, the
      // org never gets a free month.
      if (status === 'active' && !paidThrough) {
        return this.scheduleDowngrade(tx, ref, preapproval, previous);
      }
      // Auditoría run-final B2: a charge already applied never applies again
      // (a redelivery must not undo a later cancellation or manual change).
      if (chargeId) {
        const appliedBefore = await tx.auditLog.count({
          where: {
            organizationId: ref.organizationId,
            action: 'organization.plan_changed',
            metadata: { path: ['chargeId'], equals: chargeId },
          },
        });
        if (appliedBefore > 0) return { applied: false };
      }
      // A late charge of a subscription this organization already REPLACED
      // (Mercado Pago charged it before processing our cancellation) must not
      // switch the plan back nor cancel the current one. A replaced
      // subscription is one that was the org's provider reference before; a
      // genuinely new one (upgrade/downgrade) never was. The charge is left in
      // the audit log for a manual refund, and the old subscription is
      // cancelled again so it stops charging.
      if (
        paidThrough &&
        previous?.provider === 'mercadopago' &&
        previous.providerReference &&
        previous.providerReference !== preapproval.id &&
        previous.status !== 'canceled'
      ) {
        const wasCurrentBefore = await tx.auditLog.count({
          where: {
            organizationId: ref.organizationId,
            action: 'organization.plan_changed',
            metadata: { path: ['providerReference'], equals: preapproval.id },
          },
        });
        if (wasCurrentBefore > 0) {
          await this.audit.recordWithTx(tx, {
            organizationId: ref.organizationId,
            actorUserId: null,
            action: 'organization.plan_stale_charge',
            entityType: 'organization_subscription',
            entityId: ref.organizationId,
            metadata: {
              preapprovalId: preapproval.id,
              chargeId,
              amountCop: preapproval.amount,
              currentProviderReference: previous.providerReference,
            },
          });
          this.logger.warn(
            `Plan charge ${chargeId} belongs to replaced preapproval ${preapproval.id}: review a refund`,
          );
          return { applied: false, replacedPreapprovalId: preapproval.id };
        }
      }
      // The scheduled plan was cancelled or paused before it started: the
      // schedule is dropped (the plan already paid still ends on its date).
      if (status !== 'active' && previous?.scheduledProviderReference === preapproval.id) {
        await tx.organizationSubscription.update({
          where: { organizationId: ref.organizationId },
          data: { scheduledPlan: null, scheduledProviderReference: null },
        });
        await this.audit.recordWithTx(tx, {
          organizationId: ref.organizationId,
          actorUserId: null,
          action: 'organization.plan_schedule_dropped',
          entityType: 'organization_subscription',
          entityId: previous.id,
          metadata: { preapprovalId: preapproval.id, plan: ref.plan },
        });
        return { applied: true };
      }
      // Cancelling/pausing only touches the subscription THIS preapproval made.
      if (
        status !== 'active' &&
        (previous?.provider !== 'mercadopago' || previous.providerReference !== preapproval.id)
      ) {
        return { applied: false };
      }

      const candidates = [previous?.currentPeriodEnd ?? null, paidThrough].filter(
        (d): d is Date => d instanceof Date,
      );
      const currentPeriodEnd =
        candidates.length > 0 ? new Date(Math.max(...candidates.map((d) => d.getTime()))) : null;

      const data = {
        plan: ref.plan,
        status,
        provider: 'mercadopago',
        providerReference: preapproval.id,
        currentPeriodEnd,
        // A charge always settles the plan: no schedule is left pending.
        ...(status === 'active' ? { scheduledPlan: null, scheduledProviderReference: null } : {}),
      };
      // Another schedule that this charge supersedes (e.g. scheduled Crece,
      // then paid Pro again) is stopped so it never charges.
      const supersededSchedule =
        status === 'active' &&
        previous?.scheduledProviderReference &&
        previous.scheduledProviderReference !== preapproval.id
          ? previous.scheduledProviderReference
          : undefined;
      const unchanged =
        previous &&
        previous.plan === data.plan &&
        previous.status === data.status &&
        previous.provider === data.provider &&
        previous.providerReference === data.providerReference &&
        (status !== 'active' || previous.scheduledProviderReference === null) &&
        (previous.currentPeriodEnd?.getTime() ?? null) === (currentPeriodEnd?.getTime() ?? null);
      if (unchanged) return { applied: false };

      const row = await tx.organizationSubscription.upsert({
        where: { organizationId: ref.organizationId },
        create: { organizationId: ref.organizationId, ...data },
        update: data,
      });
      await this.audit.recordWithTx(tx, {
        organizationId: ref.organizationId,
        actorUserId: null,
        action: 'organization.plan_changed',
        entityType: 'organization_subscription',
        entityId: row.id,
        metadata: {
          fromPlan: previous?.plan ?? null,
          fromStatus: previous?.status ?? null,
          plan: row.plan,
          status: row.status,
          currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
          provider: 'mercadopago',
          providerReference: preapproval.id,
          ...(chargeId ? { chargeId } : {}),
        },
      });
      const replaced =
        status === 'active' &&
        previous?.provider === 'mercadopago' &&
        previous.providerReference &&
        previous.providerReference !== preapproval.id &&
        previous.status !== 'canceled'
          ? previous.providerReference
          : undefined;
      // Se enciende el plan: otro plan, otra suscripción o vuelve de pago vencido.
      const turnedOn =
        status === 'active' &&
        (previous?.plan !== ref.plan ||
          previous.status !== 'active' ||
          previous.providerReference !== preapproval.id);
      return {
        applied: true,
        ...(paidThrough
          ? {
              charged: {
                organizationId: ref.organizationId,
                plan: ref.plan,
                paidThrough: currentPeriodEnd,
              },
            }
          : {}),
        ...(replaced ? { replacedPreapprovalId: replaced } : {}),
        ...(supersededSchedule ? { alsoCancel: [supersededSchedule] } : {}),
        ...(turnedOn
          ? {
              activated: {
                organizationId: ref.organizationId,
                plan: ref.plan,
                paidThrough: currentPeriodEnd,
                key: `${preapproval.id}:${ref.plan}`,
              },
            }
          : {}),
      };
    });
  }
}
