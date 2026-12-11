import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type CoffeeOrder } from '@prisma/client';
import {
  COFFEE_CODE_PATTERN,
  COFFEE_ORDER_REFERENCE_PATTERN,
  type CoffeeShipmentEvent,
  type CoffeeShipmentStatus,
  type CoffeeShippingOption,
  type CoffeeShippingQuote,
  type CoffeeShippingQuoteInput,
  type CoffeeShippingSettings,
} from '@adoptafacil/contracts';
import type { Env } from '../../config/env.validation';
import { AuditService } from '../../core/audit/audit.service';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
} from '../../core/notifications/notification.port';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SkydropxClient,
  SkydropxError,
  type SkydropxAddress,
  type SkydropxParcel,
  type SkydropxRate,
} from './skydropx.client';
import { colombiaPostalCode } from './colombia-postal-codes';

/** Cuánto vale una cotización mostrada al comprador (Skydropx: 24 h). */
const QUOTE_TTL_MS = 60 * 60_000;
/** Una tarifa ya pagada se reusa para la guía si tiene menos de esto. */
const RATE_REUSE_MS = 20 * 60 * 60_000;
/** El comprador refresca el rastreo como mucho cada tanto. */
const LAZY_SYNC_MS = 20 * 60_000;
const MAX_OPTIONS = 4;

/** Estados en los que el paquete ya salió de la bodega. */
const MOVING: readonly CoffeeShipmentStatus[] = [
  'picked_up',
  'in_transit',
  'last_mile',
  'delivery_attempt',
  'delivered',
];
/** Estados finales: no se vuelven a consultar. */
const FINAL: readonly CoffeeShipmentStatus[] = ['delivered', 'cancelled'];

/** Lo que firma el token de una tarifa (el comprador no puede cambiar el precio). */
interface QuoteClaims {
  v: 1;
  lot: string;
  qty: number;
  dest: string;
  rate: string;
  price: number;
  carrier: string;
  service: string;
  days: number | null;
  exp: number;
}

export interface VerifiedShippingQuote {
  rateId: string;
  priceCop: number;
  carrier: string;
  service: string;
  days: number | null;
}

/** Texto comparable: sin tildes, minúsculas y espacios simples. */
export function normalizePlace(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Huella del destino: el token no sirve para otra ciudad. */
export function destinationKey(department: string, city: string, postalCode?: string | null) {
  return createHash('sha256')
    .update(`${normalizePlace(department)}|${normalizePlace(city)}|${postalCode ?? ''}`)
    .digest('base64url')
    .slice(0, 22);
}

/** `https://…?guia={tracking}` → URL con el número de guía. */
export function coffeeTrackingUrl(
  template: string | undefined,
  trackingNumber: string | null,
): string | null {
  if (!template || !trackingNumber) return null;
  return template.includes('{tracking}')
    ? template.replace('{tracking}', encodeURIComponent(trackingNumber))
    : template;
}

/** Caja del café para N bolsas: crece en alto cada 2 bolsas. */
export function coffeeParcel(
  quantity: number,
  gramsPerBag: number,
  boxCm: string,
  packagingGrams: number,
): SkydropxParcel {
  const [length, width, height] = boxCm.split('x').map(Number) as [number, number, number];
  const grams = quantity * gramsPerBag + packagingGrams;
  return {
    length,
    width,
    height: Math.min(height * Math.ceil(quantity / 2), 100),
    weight: Math.max(Math.ceil(grams / 100) / 10, 0.1),
  };
}

const ratePriority = (a: SkydropxRate, b: SkydropxRate) =>
  a.totalCop - b.totalCop || (a.days ?? 99) - (b.days ?? 99);

/**
 * Envíos del café con Skydropx PRO: cotiza en el checkout según la ciudad del
 * comprador (precio firmado: el navegador no lo puede cambiar), compra la guía
 * al confirmarse el pago, sigue el paquete (webhook + consulta) y avisa por
 * correo. Sin credenciales, todo queda apagado y el café cobra el envío fijo
 * del lote como antes.
 *
 * Nada de esto corre dentro de una transacción de base de datos: las llamadas
 * a Skydropx tardan segundos.
 */
@Injectable()
export class CoffeeShippingService {
  private readonly logger = new Logger(CoffeeShippingService.name);
  private readonly signingKey: Buffer | null;
  private readonly origin: SkydropxAddress | null;
  private readonly box: string;
  private readonly packagingGrams: number;
  private readonly autoLabel: boolean;
  private readonly trackingTemplate: string | undefined;
  private readonly webhookToken: string | undefined;
  private readonly webBase: string;
  private readonly quoteCache = new Map<string, { at: number; quote: CoffeeShippingQuote }>();
  private readonly lastLazySync = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly skydropx: SkydropxClient,
    @Inject(NOTIFICATION_PORT) private readonly notifications: NotificationPort,
    config: ConfigService<Env, true>,
  ) {
    const get = <K extends keyof Env>(key: K) => config.get(key, { infer: true }) as Env[K];
    const secret = get('SKYDROPX_CLIENT_SECRET');
    this.signingKey = secret
      ? createHash('sha256').update(`coffee-shipping-quote:${secret}`).digest()
      : null;
    const street = get('SKYDROPX_ORIGIN_STREET');
    const city = get('SKYDROPX_ORIGIN_CITY');
    const department = get('SKYDROPX_ORIGIN_DEPARTMENT');
    const phone = get('SKYDROPX_ORIGIN_PHONE');
    const email = get('SKYDROPX_ORIGIN_EMAIL');
    // Skydropx Colombia exige el código postal de origen: si no está en el
    // .env, el de la ciudad de la bodega.
    const postal =
      get('SKYDROPX_ORIGIN_POSTAL_CODE') ??
      (city && department ? colombiaPostalCode(department, city) : null);
    this.origin =
      street && city && department && phone && email
        ? {
            country_code: 'CO',
            area_level1: department,
            area_level2: city,
            area_level3: get('SKYDROPX_ORIGIN_NEIGHBORHOOD') ?? city,
            ...(postal ? { postal_code: postal } : {}),
            street1: street,
            name: get('SKYDROPX_ORIGIN_NAME'),
            company: get('SKYDROPX_ORIGIN_COMPANY'),
            phone,
            email,
            reference: 'Café AdoptaFácil',
          }
        : null;
    this.box = get('SKYDROPX_PARCEL_CM');
    this.packagingGrams = get('SKYDROPX_PACKAGING_GRAMS');
    this.autoLabel = get('SKYDROPX_AUTO_LABEL') !== false;
    this.trackingTemplate = get('SKYDROPX_TRACKING_URL');
    this.webhookToken = get('SKYDROPX_WEBHOOK_TOKEN');
    this.webBase = (get('WEB_BASE_URL') as string).replace(/\/+$/, '');
    if (this.skydropx.isConfigured() && !this.origin) {
      this.logger.warn(
        'Skydropx credentials are set but the origin address is incomplete ' +
          '(SKYDROPX_ORIGIN_STREET/CITY/DEPARTMENT/PHONE/EMAIL): coffee shipping quotes stay off.',
      );
    }
  }

  /** Cotización en vivo activa: credenciales + dirección de origen. */
  isEnabled(): boolean {
    return this.skydropx.isConfigured() && this.origin !== null && this.signingKey !== null;
  }

  settings(): CoffeeShippingSettings {
    return { skydropxEnabled: this.isEnabled(), autoLabel: this.isEnabled() && this.autoLabel };
  }

  trackingUrl(trackingNumber: string | null): string | null {
    return coffeeTrackingUrl(this.trackingTemplate, trackingNumber);
  }

  private orderLink(reference: string): string {
    return `${this.webBase}/cafe/pedido/${reference}`;
  }

  // ---------------------------------------------------------------------------
  // Token firmado de una tarifa
  // ---------------------------------------------------------------------------

  private sign(claims: QuoteClaims): string {
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const mac = createHmac('sha256', this.signingKey as Buffer)
      .update(body)
      .digest('base64url');
    return `${body}.${mac}`;
  }

  /** Valida el token del checkout contra el lote, las bolsas y el destino. */
  verifyQuoteToken(
    token: string,
    expected: { lotId: string; quantity: number; dest: string },
  ): VerifiedShippingQuote {
    const fail = () =>
      new ConflictException({
        code: 'SHIPPING_QUOTE_INVALID',
        message: 'La tarifa de envío venció o no corresponde a tu dirección. Vuelve a calcularla.',
      });
    if (!this.signingKey) throw fail();
    const [body, mac] = token.split('.');
    if (!body || !mac) throw fail();
    const expectedMac = createHmac('sha256', this.signingKey).update(body).digest();
    const given = Buffer.from(mac, 'base64url');
    if (given.length !== expectedMac.length || !timingSafeEqual(given, expectedMac)) throw fail();
    let claims: QuoteClaims;
    try {
      claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as QuoteClaims;
    } catch {
      throw fail();
    }
    if (
      claims.v !== 1 ||
      claims.exp < Date.now() ||
      claims.lot !== expected.lotId ||
      claims.qty !== expected.quantity ||
      claims.dest !== expected.dest ||
      !Number.isInteger(claims.price) ||
      claims.price < 0
    ) {
      throw fail();
    }
    return {
      rateId: claims.rate,
      priceCop: claims.price,
      carrier: claims.carrier,
      service: claims.service,
      days: claims.days,
    };
  }

  // ---------------------------------------------------------------------------
  // Cotización pública
  // ---------------------------------------------------------------------------

  private destination(
    department: string,
    city: string,
    postalCode?: string | null,
    contact?: { name: string; phone: string; email: string; street: string; reference: string },
  ): SkydropxAddress {
    return {
      country_code: 'CO',
      area_level1: department.trim(),
      area_level2: city.trim(),
      area_level3: city.trim(),
      // El comprador no tiene que saber su código postal: si no lo escribe,
      // sale de su ciudad (Skydropx Colombia lo exige).
      ...(() => {
        const postal = postalCode || colombiaPostalCode(department, city);
        return postal ? { postal_code: postal } : {};
      })(),
      ...(contact
        ? {
            name: contact.name,
            phone: contact.phone,
            email: contact.email,
            street1: contact.street,
            reference: contact.reference,
          }
        : {}),
    };
  }

  async quote(code: string, input: CoffeeShippingQuoteInput): Promise<CoffeeShippingQuote> {
    if (!this.isEnabled() || !this.origin) {
      throw new ServiceUnavailableException('El cálculo del envío no está disponible por ahora.');
    }
    if (!COFFEE_CODE_PATTERN.test(code)) throw new NotFoundException('Café no encontrado');
    const owners = await this.prisma.$queryRaw<Array<{ owner: string | null }>>(
      Prisma.sql`SELECT coffee_checkout_owner(${code}, ${input.lotId}::uuid) AS owner`,
    );
    const teamId = owners[0]?.owner;
    if (!teamId) {
      throw new ConflictException({
        code: 'LOT_NOT_ON_SALE',
        message: 'Ese lote ya no está a la venta.',
      });
    }
    const dest = destinationKey(input.department, input.city, input.postalCode);
    const cacheKey = `${input.lotId}|${input.quantity}|${dest}`;
    const cached = this.quoteCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.quote;

    const lot = await this.prisma.withOrgContext(teamId, (tx) =>
      tx.coffeeLot.findUniqueOrThrow({
        where: { id: input.lotId },
        select: { salePriceCop: true, product: { select: { presentationGrams: true } } },
      }),
    );
    const parcel = coffeeParcel(
      input.quantity,
      lot.product.presentationGrams,
      this.box,
      this.packagingGrams,
    );
    let rates: SkydropxRate[];
    try {
      rates = (
        await this.skydropx.quote(
          this.origin,
          this.destination(input.department, input.city, input.postalCode),
          parcel,
          lot.salePriceCop * input.quantity,
        )
      ).rates;
    } catch (error) {
      this.logger.warn(`coffee shipping quote failed: ${(error as Error).message}`);
      if (error instanceof SkydropxError && error.status === 422) {
        throw new ConflictException({
          code: 'SHIPPING_ADDRESS',
          message:
            'No pudimos cotizar el envío a esa ciudad. Revisa que el departamento y la ciudad estén bien escritos.',
        });
      }
      throw new BadGatewayException(
        'No pudimos calcular el envío. Intenta de nuevo en un momento.',
      );
    }
    if (rates.length === 0) {
      throw new ConflictException({
        code: 'SHIPPING_NO_COVERAGE',
        message:
          'Ninguna paquetería llega a esa dirección por ahora. Revisa que la ciudad esté bien escrita.',
      });
    }
    // Una opción por paquetería y servicio: la más barata de cada una.
    const best = new Map<string, SkydropxRate>();
    for (const r of [...rates].sort(ratePriority)) {
      const key = `${r.carrier}|${r.service}`;
      if (!best.has(key)) best.set(key, r);
    }
    const sorted = [...best.values()].sort(ratePriority).slice(0, MAX_OPTIONS);
    const minPrice = Math.min(...sorted.map((r) => r.totalCop));
    const withDays = sorted.filter((r) => r.days !== null);
    const minDays = withDays.length ? Math.min(...withDays.map((r) => r.days as number)) : null;
    const exp = Date.now() + QUOTE_TTL_MS;
    const options: CoffeeShippingOption[] = sorted.map((r) => ({
      quoteToken: this.sign({
        v: 1,
        lot: input.lotId,
        qty: input.quantity,
        dest,
        rate: r.id,
        price: r.totalCop,
        carrier: r.carrier.slice(0, 60),
        service: r.service.slice(0, 120),
        days: r.days,
        exp,
      }),
      carrier: r.carrier,
      service: r.service,
      estimatedDays: r.days,
      priceCop: r.totalCop,
      cheapest: r.totalCop === minPrice,
      fastest: minDays !== null && r.days === minDays,
    }));
    const quote = { options, expiresAt: new Date(exp).toISOString() };
    if (this.quoteCache.size > 500) this.quoteCache.clear();
    this.quoteCache.set(cacheKey, { at: Date.now(), quote });
    return quote;
  }

  // ---------------------------------------------------------------------------
  // Guía
  // ---------------------------------------------------------------------------

  /** Tras confirmarse el pago (webhook). Nunca lanza: si falla, el panel muestra el error. */
  afterPaid(teamId: string, orderId: string): void {
    if (!this.isEnabled() || !this.autoLabel) return;
    void this.createLabel(teamId, orderId, null).catch((error) =>
      this.logger.warn(`coffee auto label failed for ${orderId}: ${(error as Error).message}`),
    );
  }

  /**
   * Compra la guía de un pedido pagado. Idempotente: se "reserva" el pedido
   * con `label_pending` antes de llamar a Skydropx, así dos clics o un clic y
   * el automático nunca compran dos guías.
   */
  async createLabel(teamId: string, orderId: string, actorUserId: string | null): Promise<void> {
    if (!this.isEnabled() || !this.origin) {
      throw new ServiceUnavailableException('Skydropx no está configurado.');
    }
    const claimed = await this.prisma.withOrgContext(teamId, async (tx) => {
      const order = await tx.coffeeOrder.findUnique({
        where: { id: orderId },
        include: {
          lot: { include: { product: { select: { name: true, presentationGrams: true } } } },
        },
      });
      if (!order) throw new NotFoundException('Ese pedido no es de tu equipo.');
      if (order.status !== 'paid') {
        throw new ConflictException('Solo se genera la guía de pedidos pagados.');
      }
      if (order.skydropxShipmentId) return null;
      const { count } = await tx.coffeeOrder.updateMany({
        where: {
          id: orderId,
          skydropxShipmentId: null,
          OR: [{ shipmentStatus: null }, { shipmentStatus: 'label_failed' }],
        },
        data: { shipmentStatus: 'label_pending', shipmentError: null },
      });
      return count === 1 ? order : null;
    });
    if (!claimed) return;

    const order = claimed;
    const parcel = coffeeParcel(
      order.quantity,
      order.lot.product.presentationGrams,
      this.box,
      this.packagingGrams,
    );
    const to = this.destination(
      order.shippingDepartment,
      order.shippingCity,
      order.shippingPostalCode,
      {
        name: order.buyerName,
        phone: order.buyerPhone,
        email: order.buyerEmail,
        street: order.shippingAddress,
        reference: `Pedido ${order.reference.slice(5, 13)}`,
      },
    );
    const input = {
      from: this.origin,
      to,
      parcel,
      declaredValueCop: order.unitPriceCop * order.quantity,
      contents: `Café ${order.lot.product.name}`.slice(0, 60),
    };

    try {
      let shipment = null;
      const fresh = Date.now() - order.createdAt.getTime() < RATE_REUSE_MS;
      if (order.shippingRateId && fresh) {
        try {
          shipment = await this.skydropx.createShipment({ ...input, rateId: order.shippingRateId });
        } catch (error) {
          // La tarifa venció o cambió: se vuelve a cotizar abajo.
          if (!(error instanceof SkydropxError) || error.status >= 500) throw error;
        }
      }
      if (!shipment) {
        const { rates } = await this.skydropx.quote(
          this.origin,
          to,
          parcel,
          input.declaredValueCop,
        );
        const same = rates
          .filter((r) => r.carrier === order.shippingCarrier && r.service === order.shippingService)
          .sort(ratePriority)[0];
        const rate = same ?? [...rates].sort(ratePriority)[0];
        if (!rate) throw new SkydropxError('Sin tarifas para esta dirección', 422);
        shipment = await this.skydropx.createShipment({ ...input, rateId: rate.id });
      }
      if (!shipment.id || shipment.workflowStatus === 'failed') {
        throw new SkydropxError('La paquetería no generó la guía', 422);
      }
      await this.applyUpdate(teamId, order.id, actorUserId, {
        skydropxShipmentId: shipment.id,
        trackingNumber: shipment.trackingNumber,
        trackingCarrier: shipment.carrier ?? order.shippingCarrier,
        labelUrl: shipment.labelUrl,
        status: shipment.trackingNumber ? (shipment.status ?? 'label_created') : 'label_pending',
      });
    } catch (error) {
      const message = (error as Error).message.slice(0, 480);
      this.logger.warn(`coffee label failed for ${order.reference}: ${message}`);
      await this.prisma.withOrgContext(teamId, async (tx) => {
        await tx.coffeeOrder.update({
          where: { id: order.id },
          data: { shipmentStatus: 'label_failed', shipmentError: message },
        });
        await this.audit.recordWithTx(tx, {
          organizationId: teamId,
          actorUserId,
          action: 'coffee.shipment_label_failed',
          entityType: 'coffee_order',
          entityId: order.id,
          metadata: { reference: order.reference },
        });
      });
      if (actorUserId) {
        throw new BadGatewayException(
          'Skydropx no generó la guía. Revisa el saldo y la dirección en el panel de Skydropx.',
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rastreo
  // ---------------------------------------------------------------------------

  /** Relee el envío en Skydropx y aplica lo nuevo. */
  async sync(teamId: string, orderId: string, actorUserId: string | null = null): Promise<void> {
    if (!this.skydropx.isConfigured()) return;
    const order = await this.prisma.withOrgContext(teamId, (tx) =>
      tx.coffeeOrder.findUnique({ where: { id: orderId } }),
    );
    if (!order?.skydropxShipmentId) return;
    const shipment = await this.skydropx.getShipment(order.skydropxShipmentId);
    const trackingNumber = order.trackingNumber ?? shipment.trackingNumber;
    const carrier = order.trackingCarrier ?? shipment.carrier;
    let tracking: { status: CoffeeShipmentStatus | null; events: CoffeeShipmentEvent[] } = {
      status: null,
      events: [],
    };
    if (trackingNumber && carrier) {
      tracking = await this.skydropx.tracking(trackingNumber, carrier).catch((error) => {
        this.logger.warn(`coffee tracking failed: ${(error as Error).message}`);
        return tracking;
      });
    }
    await this.applyUpdate(teamId, order.id, actorUserId, {
      trackingNumber,
      trackingCarrier: carrier,
      labelUrl: order.labelUrl ?? shipment.labelUrl,
      status:
        tracking.status ??
        shipment.status ??
        (trackingNumber && order.shipmentStatus === 'label_pending' ? 'label_created' : null),
      events: tracking.events.length ? tracking.events : undefined,
    });
  }

  /**
   * Guarda el nuevo estado (nunca retrocede desde "entregado") y avisa al
   * comprador en los momentos que importan: guía lista y entregado.
   */
  private async applyUpdate(
    teamId: string,
    orderId: string,
    actorUserId: string | null,
    patch: {
      skydropxShipmentId?: string;
      trackingNumber?: string | null;
      trackingCarrier?: string | null;
      labelUrl?: string | null;
      status?: CoffeeShipmentStatus | null;
      events?: CoffeeShipmentEvent[];
    },
  ): Promise<void> {
    const result = await this.prisma.withOrgContext(teamId, async (tx) => {
      const order = await tx.coffeeOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: { lot: { include: { product: { select: { name: true } } } } },
      });
      const before = order.shipmentStatus as CoffeeShipmentStatus | null;
      let status = patch.status ?? before;
      if (before && FINAL.includes(before)) status = before;
      const now = new Date();
      const data: Prisma.CoffeeOrderUpdateInput = {
        shipmentStatus: status,
        shipmentSyncedAt: now,
        shipmentError: null,
      };
      if (patch.skydropxShipmentId && !order.skydropxShipmentId) {
        data.skydropxShipmentId = patch.skydropxShipmentId;
      }
      if (patch.trackingNumber && !order.trackingNumber) {
        data.trackingNumber = patch.trackingNumber.slice(0, 80);
      }
      if (patch.trackingCarrier && !order.trackingCarrier) {
        data.trackingCarrier = patch.trackingCarrier.slice(0, 60);
      }
      if (patch.labelUrl && !order.labelUrl) data.labelUrl = patch.labelUrl;
      if (patch.events) data.shipmentEvents = patch.events as unknown as Prisma.InputJsonValue;
      if (status && MOVING.includes(status) && !order.shippedAt) data.shippedAt = now;
      if (status === 'delivered' && !order.deliveredAt) data.deliveredAt = now;
      await tx.coffeeOrder.update({ where: { id: orderId }, data });

      const newTracking = Boolean(data.trackingNumber);
      if (status !== before || newTracking) {
        // Sin datos del comprador: solo el pedido y el estado.
        await this.audit.recordWithTx(tx, {
          organizationId: teamId,
          actorUserId,
          action: newTracking ? 'coffee.shipment_label_created' : 'coffee.shipment_status_changed',
          entityType: 'coffee_order',
          entityId: orderId,
          metadata: { reference: order.reference, from: before, to: status },
        });
      }
      return {
        order,
        trackingNumber: (data.trackingNumber as string | undefined) ?? order.trackingNumber,
        carrier: (data.trackingCarrier as string | undefined) ?? order.trackingCarrier,
        notifyOnTheWay: newTracking,
        notifyDelivered: status === 'delivered' && before !== 'delivered',
      };
    });
    if (result.notifyOnTheWay) await this.sendOnTheWay(result.order, result);
    if (result.notifyDelivered) await this.sendDelivered(result.order);
  }

  private async sendOnTheWay(
    order: CoffeeOrder & { lot: { product: { name: string } } },
    shipment: { trackingNumber: string | null; carrier: string | null },
  ): Promise<void> {
    const link = this.trackingUrl(shipment.trackingNumber) ?? this.orderLink(order.reference);
    const days =
      order.shippingDays === null
        ? 'según la paquetería'
        : order.shippingDays <= 1
          ? '1 día hábil'
          : `${order.shippingDays} días hábiles`;
    try {
      await this.notifications.send({
        to: order.buyerEmail,
        idempotencyKey: `coffee.shipment_on_the_way:${order.id}`,
        subject: 'Tu café ya tiene guía de envío',
        body:
          `Hola,\n\nYa empacamos ${order.quantity} × ${order.lot.product.name} y generamos tu guía.\n\n` +
          `Paquetería: ${shipment.carrier ?? order.shippingCarrier ?? '—'}\n` +
          `Número de guía: ${shipment.trackingNumber ?? '—'}\nEntrega estimada: ${days}\n\n` +
          `Sigue tu envío: ${link}\n\nReferencia: ${order.reference}`,
        template: {
          event: 'coffee.shipment_on_the_way',
          data: {
            producto: order.lot.product.name,
            cantidad: order.quantity,
            paqueteria: shipment.carrier ?? order.shippingCarrier ?? '—',
            guia: shipment.trackingNumber ?? '—',
            dias: days,
            referencia: order.reference,
            enlace: link,
          },
        },
      });
    } catch (error) {
      this.logger.warn(`coffee shipment email failed: ${(error as Error).message}`);
    }
  }

  private async sendDelivered(
    order: CoffeeOrder & { lot: { product: { name: string } } },
  ): Promise<void> {
    const link = this.orderLink(order.reference);
    try {
      await this.notifications.send({
        to: order.buyerEmail,
        idempotencyKey: `coffee.shipment_delivered:${order.id}`,
        subject: 'Tu café llegó',
        body:
          `Hola,\n\nLa paquetería confirma que tu ${order.lot.product.name} fue entregado. ` +
          `Con esta compra AdoptaFácil aporta $${order.contributionTotalCop.toLocaleString('es-CO')} ` +
          `a la campaña "${order.campaignTitle}".\n\nReferencia: ${order.reference}\n${link}`,
        template: {
          event: 'coffee.shipment_delivered',
          data: {
            producto: order.lot.product.name,
            campana: order.campaignTitle,
            aporte: order.contributionTotalCop,
            referencia: order.reference,
            enlace: link,
          },
        },
      });
    } catch (error) {
      this.logger.warn(`coffee delivered email failed: ${(error as Error).message}`);
    }
  }

  /**
   * El comprador abrió su pedido: si el rastreo tiene más de 20 minutos, se
   * relee en segundo plano (la próxima consulta ya lo trae).
   */
  refreshInBackground(reference: string, syncedAt: string | null, status: string | null): void {
    if (!this.skydropx.isConfigured() || !COFFEE_ORDER_REFERENCE_PATTERN.test(reference)) return;
    if (status && FINAL.includes(status as CoffeeShipmentStatus)) return;
    const last = Math.max(
      syncedAt ? Date.parse(syncedAt) : 0,
      this.lastLazySync.get(reference) ?? 0,
    );
    if (Date.now() - last < LAZY_SYNC_MS) return;
    if (this.lastLazySync.size > 2000) this.lastLazySync.clear();
    this.lastLazySync.set(reference, Date.now());
    void (async () => {
      const rows = await this.prisma.$queryRaw<Array<{ owner: string | null }>>(
        Prisma.sql`SELECT coffee_order_owner(${reference}) AS owner`,
      );
      const teamId = rows[0]?.owner;
      if (!teamId) return;
      const order = await this.prisma.withOrgContext(teamId, (tx) =>
        tx.coffeeOrder.findUnique({ where: { reference }, select: { id: true } }),
      );
      if (order) await this.sync(teamId, order.id);
    })().catch((error) =>
      this.logger.warn(`coffee lazy tracking refresh failed: ${(error as Error).message}`),
    );
  }

  // ---------------------------------------------------------------------------
  // Webhook
  // ---------------------------------------------------------------------------

  /**
   * `POST /coffee/webhooks/skydropx/:token`. Skydropx no documenta una firma
   * verificable, así que el cuerpo NO se cree: solo se usa para saber qué
   * guía cambió, y el estado se relee en la API con nuestras credenciales.
   */
  /** Compara el token del webhook (URL o `Authorization: Bearer`) en tiempo constante. */
  private webhookTokenMatches(given: string | undefined): boolean {
    const expected = this.webhookToken;
    if (!expected || !given) return false;
    const a = Buffer.from(given.trim());
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async syncByOwner(owner: { organization_id: string; reference: string } | undefined) {
    if (!owner) return false;
    const order = await this.prisma.withOrgContext(owner.organization_id, (tx) =>
      tx.coffeeOrder.findUnique({ where: { reference: owner.reference }, select: { id: true } }),
    );
    if (!order) return false;
    await this.sync(owner.organization_id, order.id).catch((error) =>
      this.logger.warn(`coffee webhook sync failed: ${(error as Error).message}`),
    );
    return true;
  }

  /**
   * Aviso de Skydropx. El secreto llega en la URL (`/coffee/webhooks/skydropx/:token`)
   * o en `Authorization: Bearer <token>` (así lo manda el formulario de
   * webhooks de Skydropx Colombia). El cuerpo NO se cree: solo indica qué
   * envío cambió (`data.id`, o un número de guía), y el estado se relee en la
   * API con nuestras credenciales. Si el aviso no se puede atar a un pedido
   * (p. ej. trae el id del paquete), se releen los envíos en curso.
   */
  async applyWebhook(
    tokens: { path?: string; authorization?: string },
    payload: unknown,
  ): Promise<{ applied: number }> {
    const bearer = tokens.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!this.webhookTokenMatches(tokens.path) && !this.webhookTokenMatches(bearer)) {
      throw new NotFoundException();
    }
    const numbers = new Set<string>();
    const ids = new Set<string>();
    const valid = (v: unknown): v is string =>
      typeof v === 'string' && /^[A-Za-z0-9-]{4,80}$/.test(v);
    const walk = (node: unknown, depth: number) => {
      if (depth > 6 || numbers.size + ids.size >= 10) return;
      if (Array.isArray(node)) node.forEach((n) => walk(n, depth + 1));
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if ((k === 'tracking_number' || k === 'master_tracking_number') && valid(v)) {
            numbers.add(v);
          } else if ((k === 'id' || k === 'shipment_id') && valid(v)) {
            ids.add(v);
          } else walk(v, depth + 1);
        }
      }
    };
    walk(payload, 0);
    const done = new Set<string>();
    let applied = 0;
    const apply = async (owner: { organization_id: string; reference: string } | undefined) => {
      if (!owner || done.has(owner.reference)) return;
      done.add(owner.reference);
      if (await this.syncByOwner(owner)) applied++;
    };
    for (const tn of numbers) {
      const rows = await this.prisma.$queryRaw<
        Array<{ organization_id: string; reference: string }>
      >(Prisma.sql`SELECT organization_id, reference FROM coffee_order_owner_by_tracking(${tn})`);
      await apply(rows[0]);
    }
    for (const id of ids) {
      const rows = await this.prisma.$queryRaw<
        Array<{ organization_id: string; reference: string }>
      >(Prisma.sql`SELECT organization_id, reference FROM coffee_order_owner_by_shipment(${id})`);
      await apply(rows[0]);
    }
    if (applied === 0 && numbers.size + ids.size > 0) {
      // Aviso válido que no se pudo atar (id de paquete u otro recurso): se
      // releen los envíos en curso, los más viejos primero.
      const open = await this.prisma.$queryRaw<
        Array<{ organization_id: string; reference: string }>
      >(Prisma.sql`SELECT organization_id, reference FROM coffee_open_shipments(${10}::int)`);
      for (const owner of open) await apply(owner);
    }
    return { applied };
  }
}
