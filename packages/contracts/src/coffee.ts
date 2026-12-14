// ============================================================================
// Café de AdoptaFácil: lotes con QR fijo, checkout con stock y aporte a campañas.
//
// AdoptaFácil compra café y lo revende con SU PROPIA cuenta de Mercado Pago
// (es su venta, no una donación). De cada bolsa pagada, AdoptaFácil aporta por
// voluntad propia el 20 % del margen bruto (precio de venta − precio de compra)
// a una campaña activa de una organización aprobada. El lote se publica con una
// campaña SUGERIDA; el comprador puede cambiarla por otra campaña activa antes
// de pagar. Cada bolsa conserva la campaña que tenía al pagarse.
//
// El QR impreso es uno por presentación (250 g, 450 g…) y no cambia nunca:
// `https://<dominio>/c/<código>` lleva al lote que está a la venta.
//
// Contrato aditivo. Montos en pesos enteros (COP). Fechas ISO-8601 UTC.
// ============================================================================

/** Código impreso en el QR: 8 caracteres sin 0/1/i/l/o (igual que el QR de las orgs). */
export const COFFEE_CODE_PATTERN = /^[a-hjkmnp-z2-9]{8}$/;

/** Referencia de un pedido (`external_reference` en Mercado Pago). */
export const COFFEE_ORDER_REFERENCE_PATTERN = /^cafe-[a-hjkmnp-z2-9]{24}$/;

/** Regla de aporte: 20 % del margen bruto, en puntos básicos. */
export const COFFEE_CONTRIBUTION_BPS = 2000;

/** Minutos que una bolsa queda apartada mientras el comprador paga. */
export const COFFEE_RESERVATION_MINUTES = 15;

/** Bolsas por pedido. */
export const COFFEE_MAX_UNITS_PER_ORDER = 10;

/**
 * Bolsas que una misma conexión (IP) puede tener apartadas sin pagar en un lote,
 * sin importar el correo o teléfono que escriba. Dos pedidos completos: deja
 * espacio a una feria con wifi compartido sin que alguien acapare el lote.
 */
export const COFFEE_MAX_UNPAID_UNITS_PER_REQUESTER = 2 * COFFEE_MAX_UNITS_PER_ORDER;

/** Dominio por defecto del QR impreso. */
export const COFFEE_DEFAULT_QR_DOMAIN = 'adoptafacil.org';

/**
 * Aporte por bolsa: 20 % de (venta − compra), redondeado al peso. Nunca
 * negativo: si se vende por debajo del costo no hay margen que aportar.
 */
export function coffeeContributionPerUnit(
  salePriceCop: number,
  unitCostCop: number,
  bps: number = COFFEE_CONTRIBUTION_BPS,
): number {
  const margin = salePriceCop - unitCostCop;
  if (!Number.isFinite(margin) || margin <= 0) return 0;
  return Math.round((margin * bps) / 10_000);
}

/** URL de una presentación (la que va escrita bajo el QR, para compararla). */
export function coffeeQrUrl(domain: string, code: string): string {
  return `https://${domain}/c/${code}`;
}

/** Lo que codifica el QR impreso: la misma URL marcada como escaneo (`?o=qr`). */
export function coffeeQrScanUrl(domain: string, code: string): string {
  return `${coffeeQrUrl(domain, code)}?o=qr`;
}

export const COFFEE_LOT_STATUSES = ['draft', 'on_sale', 'paused', 'closed'] as const;
export type CoffeeLotStatus = (typeof COFFEE_LOT_STATUSES)[number];

/**
 * `pending`: bolsa apartada mientras paga (hasta `reservedUntil`).
 * `paid`: pago aprobado; cuenta para stock y aporte.
 * `needs_refund`: el pago llegó cuando ya no había bolsas: se devuelve.
 * `expired` / `rejected` / `cancelled`: no se pagó; la bolsa se liberó.
 * `refunded`: devuelto o contracargo; no cuenta para el aporte.
 */
export const COFFEE_ORDER_STATUSES = [
  'pending',
  'paid',
  'needs_refund',
  'expired',
  'rejected',
  'cancelled',
  'refunded',
] as const;
export type CoffeeOrderStatus = (typeof COFFEE_ORDER_STATUSES)[number];

/** Campaña que puede recibir el aporte (activa, de una organización aprobada). */
export interface CoffeeCampaignOption {
  id: string;
  title: string;
  organizationName: string;
  /** ISO-8601 UTC. */
  deadline: string;
}

/**
 * Parámetro de la tienda (`/cafe?campana=<id>`) y de la página de compra
 * (`/c/:code?campana=<id>`) que deja escogida la campaña de una fundación. Es
 * el link con el que cada fundación vende el café a sus seguidores.
 */
export const COFFEE_CAMPAIGN_QUERY_PARAM = 'campana';

/**
 * `GET /campaigns/:id/coffee`: lo que el café le ha dejado a UNA campaña de la
 * organización que consulta. Solo totales, sin datos de compradores. Las bolsas
 * suman pedidos en línea pagados y ventas en persona (los reversos restan).
 */
export interface CampaignCoffeeSummary {
  campaignId: string;
  bagsSold: number;
  /** Aporte comprometido con la campaña (COP enteros). */
  contributionCommittedCop: number;
  /** Aporte ya entregado por AdoptaFácil, con soporte (COP enteros). */
  contributionDeliveredCop: number;
  /** Comprometido − entregado (COP enteros). */
  contributionPendingCop: number;
}

// ---------------------------------------------------------------------------
// Público (sin sesión)
// ---------------------------------------------------------------------------

/** `GET /public/coffee/:code` — lo que ve quien escanea el QR. */
export interface PublicCoffeeOffer {
  code: string;
  productName: string;
  presentationGrams: number;
  description: string | null;
  /** Lote a la venta; `null` si ninguno está a la venta ahora. */
  lot: {
    id: string;
    lotCode: string;
    salePriceCop: number;
    shippingFeeCop: number;
    /** Bolsas que se pueden comprar ya (stock − pagadas − apartadas). */
    availableUnits: number;
    contributionPerUnitCop: number;
    /** Campaña sugerida, si sigue activa. */
    suggestedCampaign: CoffeeCampaignOption | null;
  } | null;
  /** Si se puede pagar en línea ahora (cuenta de Mercado Pago de AdoptaFácil
   *  configurada). Ausente en respuestas viejas = sí. */
  onlineCheckout?: boolean;
  /** Si el envío se cotiza en vivo con la paquetería (Skydropx) según la
   *  ciudad del comprador. Ausente o `false` = se cobra `lot.shippingFeeCop`. */
  shippingQuotes?: boolean;
  /** Totales públicos del programa de café (todas las presentaciones del equipo). */
  impact: {
    unitsSold: number;
    contributionCommittedCop: number;
    contributionDeliveredCop: number;
  };
}

/** Una presentación a la venta en la tienda pública (`GET /public/coffee`). */
export interface PublicCoffeeCatalogItem {
  code: string;
  productName: string;
  presentationGrams: number;
  description: string | null;
  /** Precio de la bolsa del lote a la venta (COP). */
  salePriceCop: number;
  shippingFeeCop: number;
  /** Bolsas que se pueden comprar ya; 0 = agotado por ahora. */
  availableUnits: number;
  contributionPerUnitCop: number;
}

/** `GET /public/coffee` — la tienda: presentaciones con un lote a la venta. */
export interface PublicCoffeeCatalog {
  items: PublicCoffeeCatalogItem[];
  /** Si el pago en línea está disponible ahora. */
  onlineCheckout: boolean;
}

/** `GET /public/coffee/campaigns` — campañas que el comprador puede elegir. */
export interface PublicCoffeeCampaigns {
  items: CoffeeCampaignOption[];
}

export interface CoffeeBuyerInput {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  department: string;
  /** Código postal de 6 dígitos (opcional; mejora la cotización del envío). */
  postalCode?: string;
}

/** `POST /public/coffee/:code/checkout`. */
export interface CoffeeCheckoutInput {
  lotId: string;
  quantity: number;
  campaignId: string;
  buyer: CoffeeBuyerInput;
  /** Tarifa de envío elegida (`CoffeeShippingOption.quoteToken`). Obligatoria
   *  cuando la oferta tiene `shippingQuotes: true`. */
  shippingQuoteToken?: string;
  /** Autorización de tratamiento de datos (Ley 1581): debe ser `true`. */
  acceptPrivacy: true;
}

export interface CoffeeCheckoutResult {
  reference: string;
  /** Checkout de Mercado Pago (cuenta de AdoptaFácil). */
  checkoutUrl: string;
  /** ISO-8601 UTC: hasta cuándo están apartadas las bolsas. */
  reservedUntil: string;
  totalCop: number;
}

// ---------------------------------------------------------------------------
// Envíos (Skydropx)
// ---------------------------------------------------------------------------

/** Departamentos de Colombia (y Bogotá D.C.) para la dirección de envío. */
export const COLOMBIA_DEPARTMENTS = [
  'Amazonas',
  'Antioquia',
  'Arauca',
  'Atlántico',
  'Bogotá D.C.',
  'Bolívar',
  'Boyacá',
  'Caldas',
  'Caquetá',
  'Casanare',
  'Cauca',
  'Cesar',
  'Chocó',
  'Córdoba',
  'Cundinamarca',
  'Guainía',
  'Guaviare',
  'Huila',
  'La Guajira',
  'Magdalena',
  'Meta',
  'Nariño',
  'Norte de Santander',
  'Putumayo',
  'Quindío',
  'Risaralda',
  'San Andrés y Providencia',
  'Santander',
  'Sucre',
  'Tolima',
  'Valle del Cauca',
  'Vaupés',
  'Vichada',
] as const;

/** Código postal colombiano (6 dígitos, 4-72). */
export const COLOMBIA_POSTAL_CODE_PATTERN = /^[0-9]{6}$/;

/** `POST /public/coffee/:code/shipping-quote`. */
export interface CoffeeShippingQuoteInput {
  lotId: string;
  quantity: number;
  city: string;
  department: string;
  postalCode?: string;
}

/** Una opción de envío cotizada en vivo. */
export interface CoffeeShippingOption {
  /** Prueba firmada de la tarifa: va tal cual en el checkout. */
  quoteToken: string;
  carrier: string;
  service: string;
  /** Días hábiles estimados de entrega (si la paquetería los da). */
  estimatedDays: number | null;
  priceCop: number;
  /** La más barata y la más rápida, para resaltarlas. */
  cheapest: boolean;
  fastest: boolean;
}

export interface CoffeeShippingQuote {
  options: CoffeeShippingOption[];
  /** ISO-8601 UTC: hasta cuándo vale la cotización. */
  expiresAt: string;
}

export const COFFEE_SHIPMENT_STATUSES = [
  'label_pending',
  'label_failed',
  'label_created',
  'picked_up',
  'in_transit',
  'last_mile',
  'delivery_attempt',
  'delivered',
  'exception',
  'cancelled',
] as const;
export type CoffeeShipmentStatus = (typeof COFFEE_SHIPMENT_STATUSES)[number];

/** Un movimiento del paquete, tal como lo reporta la paquetería. */
export interface CoffeeShipmentEvent {
  /** ISO-8601 UTC. */
  at: string;
  description: string;
  location: string | null;
}

/** El envío de un pedido pagado, visible para el comprador. */
export interface PublicCoffeeShipping {
  carrier: string | null;
  service: string | null;
  estimatedDays: number | null;
  /** `null`: aún sin guía. `label_failed` nunca se muestra al comprador. */
  status: CoffeeShipmentStatus | null;
  trackingNumber: string | null;
  /** Página de rastreo con la marca de AdoptaFácil (Skydropx), si hay guía. */
  trackingUrl?: string | null;
  events: CoffeeShipmentEvent[];
  shippedAt: string | null;
  deliveredAt: string | null;
  syncedAt: string | null;
}

/** `GET /public/coffee/orders/:reference` — estado sin datos personales. */
export interface PublicCoffeeOrderStatus {
  reference: string;
  status: CoffeeOrderStatus;
  productName: string;
  lotCode: string;
  quantity: number;
  totalCop: number;
  campaignTitle: string;
  organizationName: string;
  contributionTotalCop: number;
  /** Ausentes en respuestas viejas. */
  shippingFeeCop?: number;
  /** Solo en pedidos pagados. */
  shipping?: PublicCoffeeShipping | null;
}

// ---------------------------------------------------------------------------
// Panel del equipo de plataforma
// ---------------------------------------------------------------------------

export interface CoffeeLotView {
  id: string;
  productId: string;
  lotCode: string;
  status: CoffeeLotStatus;
  salePriceCop: number;
  unitCostCop: number;
  shippingFeeCop: number;
  stockUnits: number;
  contributionBps: number;
  contributionPerUnitCop: number;
  defaultCampaignId: string | null;
  defaultCampaignTitle: string | null;
  /** Bolsas vendidas: pagadas en línea + vendidas en persona (neto de reversos). */
  unitsSold: number;
  /** De `unitsSold`, las vendidas en persona (neto de reversos). */
  unitsSoldInPerson: number;
  unitsReserved: number;
  availableUnits: number;
  /** Ventas sin envío: pedidos pagados + ventas físicas (neto de reversos). */
  revenueCop: number;
  /** Aporte comprometido: pedidos pagados + ventas físicas (neto de reversos). */
  contributionCommittedCop: number;
  /** Hay una aprobación pendiente para publicarlo o cambiar su campaña. */
  pendingApproval: 'coffee.lot_publish' | 'coffee.lot_campaign' | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface CoffeeProductView {
  id: string;
  code: string;
  name: string;
  presentationGrams: number;
  description: string | null;
  qrDomain: string;
  qrUrl: string;
  isActive: boolean;
  /** Visitas a la página del producto en los últimos 30 días. */
  visitsLast30Days: { qr: number; web: number };
  visitsTotal: { qr: number; web: number };
  lots: CoffeeLotView[];
}

export interface CoffeeCampaignBalance {
  campaignId: string;
  campaignTitle: string;
  organizationName: string;
  committedCop: number;
  deliveredCop: number;
  pendingCop: number;
}

export interface CoffeeDashboard {
  products: CoffeeProductView[];
  campaigns: CoffeeCampaignBalance[];
  /** Dominios permitidos para imprimir el QR. */
  qrDomains: string[];
  checkoutEnabled: boolean;
  /** Envíos con Skydropx (ausente en respuestas viejas = apagado). */
  shipping?: CoffeeShippingSettings;
}

export interface CoffeeOrderView {
  id: string;
  reference: string;
  status: CoffeeOrderStatus;
  productName: string;
  lotCode: string;
  quantity: number;
  unitPriceCop: number;
  shippingFeeCop: number;
  totalCop: number;
  contributionTotalCop: number;
  campaignTitle: string;
  organizationName: string;
  buyer: CoffeeBuyerInput;
  createdAt: string;
  paidAt: string | null;
  shippedAt: string | null;
  receiptSentAt: string | null;
  /** Envío con Skydropx (ausente en respuestas viejas). */
  shipment?: {
    carrier: string | null;
    service: string | null;
    estimatedDays: number | null;
    status: CoffeeShipmentStatus | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    /** PDF de la guía para imprimir. */
    labelUrl: string | null;
    error: string | null;
    deliveredAt: string | null;
    syncedAt: string | null;
  };
}

/** `GET /platform/coffee` incluye si Skydropx está conectado. */
export interface CoffeeShippingSettings {
  skydropxEnabled: boolean;
  autoLabel: boolean;
}

export interface CreateCoffeeProductInput {
  name: string;
  presentationGrams: number;
  description?: string;
  qrDomain: string;
}

export interface CreateCoffeeLotInput {
  lotCode: string;
  salePriceCop: number;
  unitCostCop: number;
  shippingFeeCop: number;
  stockUnits: number;
  defaultCampaignId: string;
}

/** Borrador: todo editable. A la venta: solo el stock (nunca por debajo de lo vendido). */
export type UpdateCoffeeLotInput = Partial<CreateCoffeeLotInput>;

export interface CreateCoffeeDeliveryInput {
  campaignId: string;
  amountCop: number;
  /** YYYY-MM-DD (día en Colombia en que se entregó). */
  deliveredOn: string;
  /** Soporte: número de transacción, comprobante, enlace. */
  evidence: string;
}

export interface CoffeeDeliveryView {
  id: string;
  campaignId: string;
  campaignTitle: string;
  amountCop: number;
  deliveredOn: string;
  evidence: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Ventas físicas (feria, punto de venta, entrega en mano)
// ---------------------------------------------------------------------------

/** Bolsas por venta física (el stock del lote manda; esto solo acota el formulario). */
export const COFFEE_MAX_UNITS_PER_PHYSICAL_SALE = 10_000;

/** Total máximo de una venta física (cabe en un entero de 32 bits). */
export const COFFEE_MAX_PHYSICAL_SALE_TOTAL_COP = 2_000_000_000;

/** `sale`: venta registrada. `reversal`: anula por completo una venta mal registrada. */
export const COFFEE_PHYSICAL_SALE_KINDS = ['sale', 'reversal'] as const;
export type CoffeePhysicalSaleKind = (typeof COFFEE_PHYSICAL_SALE_KINDS)[number];

/** `buyer`: la campaña la eligió el comprador. `lot_default`: la sugerida del lote. */
export type CoffeePhysicalSaleCampaignSource = 'buyer' | 'lot_default';

/**
 * `POST /platform/coffee/lots/:id/physical-sales` — venta física de un lote
 * publicado (a la venta o en pausa). Descuenta stock y suma el aporte (misma
 * regla del lote) a la campaña elegida, o a la sugerida del lote si no hay.
 */
export interface CreateCoffeePhysicalSaleInput {
  quantity: number;
  /** Precio por bolsa cobrado en la venta (por defecto, el del lote). */
  unitPriceCop: number;
  /** Campaña que eligió el comprador; si falta, la sugerida del lote. */
  campaignId?: string;
  /** YYYY-MM-DD: día de la venta en Colombia (no futuro). */
  soldOn: string;
  /** Nota opcional (lugar, evento). Sin datos personales del comprador. */
  note?: string;
}

/** `POST /platform/coffee/physical-sales/:id/reverse` — anula una venta, una sola vez. */
export interface ReverseCoffeePhysicalSaleInput {
  /** Por qué se anula (queda en el registro y en la bitácora). */
  reason: string;
}

/** `GET /platform/coffee/physical-sales` — ventas y reversos, lo más reciente primero. */
export interface CoffeePhysicalSaleView {
  id: string;
  lotId: string;
  productName: string;
  lotCode: string;
  kind: CoffeePhysicalSaleKind;
  /** En un reverso: la venta que anula. */
  reversesSaleId: string | null;
  /** En una venta: el reverso que la anuló, si lo hay. */
  reversedById: string | null;
  /** Negativos en un reverso. */
  quantity: number;
  unitPriceCop: number;
  totalCop: number;
  contributionPerUnitCop: number;
  contributionTotalCop: number;
  campaignId: string;
  campaignTitle: string;
  organizationName: string;
  campaignSource: CoffeePhysicalSaleCampaignSource;
  /** YYYY-MM-DD (Colombia). */
  soldOn: string;
  /** Nota de la venta o motivo del reverso. */
  note: string | null;
  createdAt: string;
}

/** Payloads de la doble aprobación (platform-workspace). */
export interface CoffeeLotPublishPayload {
  lotId: string;
  /** Lo que el aprobador ve y aprueba; si el lote cambió, la aprobación falla. */
  salePriceCop: number;
  unitCostCop: number;
  shippingFeeCop: number;
  stockUnits: number;
  defaultCampaignId: string;
}

export interface CoffeeLotCampaignPayload {
  lotId: string;
  campaignId: string;
}
