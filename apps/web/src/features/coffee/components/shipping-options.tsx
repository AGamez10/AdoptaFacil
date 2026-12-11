import type { CoffeeShippingOption } from '@adoptafacil/contracts';
import { Badge, Button, Skeleton } from '@adoptafacil/ui';
import { carrierName, formatCop, formatDeliveryDays } from '../model/coffee-format';

export type ShippingQuoteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; options: CoffeeShippingOption[] }
  | { status: 'error'; message: string };

/**
 * Las opciones de envío cotizadas en vivo para la ciudad del comprador. Se
 * elige una con un clic; la más barata y la más rápida van marcadas.
 */
export function ShippingOptions({
  state,
  selected,
  canQuote,
  onQuote,
  onSelect,
}: {
  state: ShippingQuoteState;
  selected: string | null;
  canQuote: boolean;
  onQuote: () => void;
  onSelect: (option: CoffeeShippingOption) => void;
}) {
  return (
    <fieldset className="space-y-3" data-testid="coffee-shipping">
      <legend className="flex w-full items-center justify-between gap-2">
        <span className="text-base font-bold">¿Cómo quieres recibirlo?</span>
        {state.status === 'ready' && (
          <button
            type="button"
            className="text-sm font-bold text-[var(--af-teal-ink)] hover:underline"
            onClick={onQuote}
          >
            Volver a calcular
          </button>
        )}
      </legend>

      {state.status === 'idle' && (
        <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          <p>
            Escribe tu ciudad y departamento y te mostramos las paqueterías que llegan hasta tu
            puerta, con precio y tiempo de entrega reales.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            disabled={!canQuote}
            onClick={onQuote}
          >
            Calcular envío
          </Button>
        </div>
      )}

      {state.status === 'loading' && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-sm text-muted-foreground">
            Consultando las paqueterías para tu ciudad… puede tardar unos segundos.
          </p>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}

      {state.status === 'error' && (
        <div className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive" role="alert">
          <p>{state.message}</p>
          <Button type="button" variant="outline" className="mt-3" onClick={onQuote}>
            Intentar de nuevo
          </Button>
        </div>
      )}

      {state.status === 'ready' &&
        state.options.map((o) => (
          <label
            key={o.quoteToken}
            className="flex cursor-pointer items-center gap-3 rounded-xl border bg-background p-4 transition-colors has-[:checked]:border-[var(--af-teal-ink)] has-[:checked]:bg-[var(--af-cream)]"
          >
            <input
              type="radio"
              name="shipping-option"
              checked={selected === o.quoteToken}
              onChange={() => onSelect(o)}
            />
            <span className="flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{carrierName(o.carrier)}</span>
                {o.cheapest && <Badge>Más económico</Badge>}
                {o.fastest && !o.cheapest && <Badge variant="outline">Más rápido</Badge>}
              </span>
              <span className="block text-sm text-muted-foreground">
                {o.service} · {formatDeliveryDays(o.estimatedDays)}
              </span>
            </span>
            <span className="text-right font-extrabold">{formatCop(o.priceCop)}</span>
          </label>
        ))}

      {state.status === 'ready' && (
        <p className="text-xs text-muted-foreground">
          Recibirás el número de guía por correo y podrás seguir tu paquete en todo momento.
        </p>
      )}
    </fieldset>
  );
}
