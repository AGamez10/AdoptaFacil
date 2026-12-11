import type {
  CoffeeLotStatus,
  CoffeeOrderStatus,
  CoffeeShipmentStatus,
} from '@adoptafacil/contracts';

const pesos = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

/** `27999` → `$ 27.999` (pesos enteros, formato colombiano). */
export function formatCop(value: number): string {
  return pesos.format(value);
}

const colombiaDate = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});

/** ISO UTC → fecha y hora de Colombia (solo presentación). */
export function formatColombiaDateTime(iso: string): string {
  return colombiaDate.format(new Date(iso));
}

const colombiaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Hoy en Colombia (`YYYY-MM-DD`), para fechas que el equipo registra. */
export function colombiaToday(now: Date = new Date()): string {
  return colombiaDay.format(now);
}

export const LOT_STATUS_LABEL: Record<CoffeeLotStatus, string> = {
  draft: 'Borrador',
  on_sale: 'A la venta',
  paused: 'En pausa',
  closed: 'Cerrado',
};

export const ORDER_STATUS_LABEL: Record<CoffeeOrderStatus, string> = {
  pending: 'Esperando pago',
  paid: 'Pagado',
  needs_refund: 'Devolver dinero',
  expired: 'Reserva vencida',
  rejected: 'Pago rechazado',
  cancelled: 'Cancelado',
  refunded: 'Devuelto',
};

/** Total de un pedido: bolsas × precio + envío. */
export function orderTotal(quantity: number, unitPriceCop: number, shippingFeeCop: number): number {
  return quantity * unitPriceCop + shippingFeeCop;
}

export const SHIPMENT_STATUS_LABEL: Record<CoffeeShipmentStatus, string> = {
  label_pending: 'Preparando tu guía',
  label_failed: 'Guía sin generar',
  label_created: 'Guía lista, esperando recolección',
  picked_up: 'Recogido por la paquetería',
  in_transit: 'En camino',
  last_mile: 'En reparto en tu ciudad',
  delivery_attempt: 'Intento de entrega',
  delivered: 'Entregado',
  exception: 'Novedad en el envío',
  cancelled: 'Envío cancelado',
};

/** `3` → `3 días hábiles`; `null` → texto neutro. */
export function formatDeliveryDays(days: number | null | undefined): string {
  if (days === null || days === undefined) return 'Tiempo según la paquetería';
  if (days <= 1) return 'Llega en 1 día hábil';
  return `Llega en ${days} días hábiles`;
}

/** Nombre de paquetería legible: `interrapidisimo` → `Interrapidisimo`. */
export function carrierName(raw: string | null | undefined): string {
  if (!raw) return 'Paquetería';
  return raw.replace(/[_-]+/g, ' ').replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}
