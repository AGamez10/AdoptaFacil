import type { CoffeeShipmentStatus, PublicCoffeeShipping } from '@adoptafacil/contracts';
import {
  carrierName,
  formatColombiaDateTime,
  formatDeliveryDays,
  SHIPMENT_STATUS_LABEL,
} from '../model/coffee-format';

const STEPS: Array<{ key: string; label: string; reached: CoffeeShipmentStatus[] }> = [
  {
    key: 'paid',
    label: 'Pago confirmado',
    reached: [],
  },
  {
    key: 'label',
    label: 'Guía generada',
    reached: [
      'label_created',
      'picked_up',
      'in_transit',
      'last_mile',
      'delivery_attempt',
      'delivered',
    ],
  },
  {
    key: 'transit',
    label: 'En camino',
    reached: ['picked_up', 'in_transit', 'last_mile', 'delivery_attempt', 'delivered'],
  },
  { key: 'delivered', label: 'Entregado', reached: ['delivered'] },
];

/**
 * El viaje del café hasta la casa del comprador: pasos, número de guía,
 * enlace a la página de rastreo de AdoptaFácil y los movimientos que reporta
 * la paquetería.
 */
export function ShipmentTracker({ shipping }: { shipping: PublicCoffeeShipping }) {
  const status = shipping.status;
  const reachedIndex = STEPS.reduce(
    (acc, step, i) => (i === 0 || (status && step.reached.includes(status)) ? i : acc),
    0,
  );
  const alert = status === 'exception' || status === 'delivery_attempt' || status === 'cancelled';

  return (
    <section
      className="space-y-4 rounded-2xl border border-[var(--af-teal-ink)]/30 bg-[var(--af-cream)] p-5"
      data-testid="coffee-shipment"
      aria-label="Seguimiento del envío"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[var(--af-teal-ink)]">
            Tu envío
          </p>
          <h2 className="text-lg font-extrabold">
            {status ? SHIPMENT_STATUS_LABEL[status] : 'Preparando tu pedido'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {carrierName(shipping.carrier)}
            {shipping.service ? ` · ${shipping.service}` : ''}
            {status !== 'delivered' ? ` · ${formatDeliveryDays(shipping.estimatedDays)}` : ''}
          </p>
        </div>
        <span className="text-3xl" aria-hidden>
          {status === 'delivered' ? '🎁' : '📦'}
        </span>
      </header>

      <ol className="grid grid-cols-4 gap-1" aria-label="Pasos del envío">
        {STEPS.map((step, i) => {
          const done = i <= reachedIndex;
          return (
            <li key={step.key} className="space-y-1 text-center">
              <span
                className={`block h-1.5 rounded-full ${done ? 'bg-[var(--af-teal-ink)]' : 'bg-foreground/10'}`}
              />
              <span
                className={`block text-[11px] leading-tight sm:text-xs ${done ? 'font-bold' : 'text-muted-foreground'}`}
              >
                {step.label}
              </span>
              <span className="sr-only">{done ? '(completado)' : '(pendiente)'}</span>
            </li>
          );
        })}
      </ol>

      {alert && (
        <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-900" role="status">
          La paquetería reportó una novedad. Si no se resuelve en un día, escríbenos y lo
          solucionamos contigo.
        </p>
      )}

      {shipping.trackingNumber ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-background p-3">
          <div>
            <p className="text-xs text-muted-foreground">Número de guía</p>
            <p className="font-mono text-base font-bold tracking-wide">{shipping.trackingNumber}</p>
          </div>
          {shipping.trackingUrl && (
            <a
              href={shipping.trackingUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex rounded-full bg-[var(--af-teal-ink)] px-4 py-2 text-sm font-bold text-white"
            >
              Rastrear mi paquete
            </a>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Estamos empacando tu café. Te enviamos el número de guía al correo apenas la paquetería la
          genere.
        </p>
      )}

      {shipping.events.length > 0 && (
        <ol className="space-y-3 border-l-2 border-[var(--af-teal-ink)]/30 pl-4">
          {shipping.events.slice(0, 8).map((e) => (
            <li key={`${e.at}-${e.description}`} className="relative">
              <span
                className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--af-teal-ink)]"
                aria-hidden
              />
              <p className="text-sm font-medium">{e.description}</p>
              <p className="text-xs text-muted-foreground">
                {formatColombiaDateTime(e.at)}
                {e.location ? ` · ${e.location}` : ''}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
