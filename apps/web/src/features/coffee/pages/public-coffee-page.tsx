import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  COFFEE_CAMPAIGN_QUERY_PARAM,
  COFFEE_MAX_UNITS_PER_ORDER,
  COFFEE_RESERVATION_MINUTES,
  COLOMBIA_DEPARTMENTS,
  COLOMBIA_POSTAL_CODE_PATTERN,
  type CoffeeBuyerInput,
  type CoffeeCampaignOption,
  type CoffeeShippingOption,
  type PublicCoffeeOffer,
} from '@adoptafacil/contracts';
import { Badge, Button, EmptyState, Input, Skeleton } from '@adoptafacil/ui';
import { officialWhatsappUrl } from '../../../lib/contact';
import { useDocumentTitle } from '../../../lib/use-document-title';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import {
  CoffeeApiError,
  fetchCoffeeCampaigns,
  fetchCoffeeOffer,
  quoteCoffeeShipping,
  startCoffeeCheckout,
} from '../api/coffee-api';
import { ShippingOptions, type ShippingQuoteState } from '../components/shipping-options';
import { formatCop, orderTotal } from '../model/coffee-format';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; offer: PublicCoffeeOffer }
  | { status: 'not-found' }
  | { status: 'error' };

const EMPTY_BUYER: CoffeeBuyerInput = {
  fullName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  department: '',
  postalCode: '',
};

type TextField = Exclude<keyof CoffeeBuyerInput, 'postalCode'>;

const FIELDS: Array<{
  key: TextField;
  label: string;
  type?: string;
  autoComplete: string;
}> = [
  { key: 'fullName', label: 'Nombre completo', autoComplete: 'name' },
  {
    key: 'email',
    label: 'Correo (aquí llega tu comprobante)',
    type: 'email',
    autoComplete: 'email',
  },
  { key: 'phone', label: 'Celular', type: 'tel', autoComplete: 'tel' },
  {
    key: 'address',
    label: 'Dirección de entrega (con barrio, apto o torre)',
    autoComplete: 'street-address',
  },
];

/**
 * `/c/:code` — la página a la que lleva el QR impreso en la bolsa. El QR no
 * cambia nunca: muestra el lote que está a la venta, el aporte por bolsa y la
 * campaña sugerida, que el comprador puede cambiar por otra activa. Al pagar,
 * las bolsas quedan apartadas 15 minutos y se abre Mercado Pago (cuenta de
 * AdoptaFácil).
 */
export function PublicCoffeePage() {
  const { code = '' } = useParams<{ code: string }>();
  const [params] = useSearchParams();
  const source = params.get('o') === 'qr' ? 'qr' : 'web';
  // Link de una fundación (`?campana=<id>`): deja escogida su campaña si sigue
  // activa; si no, queda la sugerida del lote, como sin link.
  const linkedCampaignId = params.get(COFFEE_CAMPAIGN_QUERY_PARAM)?.trim() || null;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [campaigns, setCampaigns] = useState<CoffeeCampaignOption[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [buyer, setBuyer] = useState<CoffeeBuyerInput>(EMPTY_BUYER);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<ShippingQuoteState>({ status: 'idle' });
  const [shippingOption, setShippingOption] = useState<CoffeeShippingOption | null>(null);

  const offer = state.status === 'ready' ? state.offer : null;
  useDocumentTitle(offer ? `${offer.productName} · AdoptaFácil` : 'Café de AdoptaFácil');

  const load = useCallback(
    async (countVisit: boolean) => {
      const next = await fetchCoffeeOffer(code, countVisit ? source : 'web');
      setState(next ? { status: 'ready', offer: next } : { status: 'not-found' });
      return next;
    },
    [code, source],
  );

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    fetchCoffeeOffer(code, source)
      .then((next) => {
        if (!active) return;
        setState(next ? { status: 'ready', offer: next } : { status: 'not-found' });
        setCampaignId(next?.lot?.suggestedCampaign?.id ?? null);
        if (next?.lot && !next.lot.suggestedCampaign) setChoosing(true);
        if (next?.lot && linkedCampaignId) {
          fetchCoffeeCampaigns()
            .then((options) => {
              if (!active) return;
              setCampaigns(options);
              if (options.some((c) => c.id === linkedCampaignId)) {
                setCampaignId(linkedCampaignId);
                setChoosing(false);
              }
            })
            .catch(() => undefined);
        }
      })
      .catch(() => {
        if (active) setState({ status: 'error' });
      });
    return () => {
      active = false;
    };
  }, [code, source, attempt, linkedCampaignId]);

  useEffect(() => {
    if (!choosing || campaigns) return;
    fetchCoffeeCampaigns()
      .then(setCampaigns)
      .catch(() => setCampaigns([]));
  }, [choosing, campaigns]);

  const lot = offer?.lot ?? null;
  const maxUnits = lot ? Math.min(COFFEE_MAX_UNITS_PER_ORDER, lot.availableUnits) : 0;
  const chosen = useMemo<CoffeeCampaignOption | null>(() => {
    if (!campaignId) return null;
    if (lot?.suggestedCampaign?.id === campaignId) return lot.suggestedCampaign;
    return campaigns?.find((c) => c.id === campaignId) ?? null;
  }, [campaignId, campaigns, lot]);

  useEffect(() => {
    if (maxUnits > 0 && quantity > maxUnits) setQuantity(maxUnits);
  }, [maxUnits, quantity]);

  // Envío cotizado en vivo (Skydropx): cambiar bolsas o destino invalida la tarifa.
  const liveShipping = offer?.shippingQuotes === true;
  const postalCode = buyer.postalCode?.trim() ?? '';
  const postalOk = postalCode === '' || COLOMBIA_POSTAL_CODE_PATTERN.test(postalCode);
  const canQuote = buyer.department.trim().length >= 2 && buyer.city.trim().length >= 2 && postalOk;
  useEffect(() => {
    setQuote({ status: 'idle' });
    setShippingOption(null);
  }, [quantity, buyer.city, buyer.department, postalCode]);

  const runQuote = async () => {
    if (!lot || !canQuote) return;
    setQuote({ status: 'loading' });
    setShippingOption(null);
    try {
      const result = await quoteCoffeeShipping(code, {
        lotId: lot.id,
        quantity,
        city: buyer.city.trim(),
        department: buyer.department.trim(),
        ...(postalCode ? { postalCode } : {}),
      });
      setQuote({ status: 'ready', options: result.options });
      const cheapest = result.options.find((o) => o.cheapest) ?? result.options[0];
      if (cheapest) setShippingOption(cheapest);
    } catch (err) {
      setQuote({
        status: 'error',
        message:
          err instanceof Error ? err.message : 'No pudimos calcular el envío. Intenta de nuevo.',
      });
    }
  };
  const shippingFee = liveShipping
    ? (shippingOption?.priceCop ?? null)
    : (lot?.shippingFeeCop ?? 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!lot || !campaignId) {
      setError('Elige la campaña que quieres apoyar.');
      return;
    }
    if (!accepted) {
      setError('Debes autorizar el tratamiento de tus datos para poder enviarte el café.');
      return;
    }
    if (!postalOk) {
      setError('El código postal tiene 6 números. Si no lo sabes, déjalo vacío.');
      return;
    }
    if (liveShipping && !shippingOption) {
      setError('Calcula el envío y elige cómo quieres recibir tu café.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await startCoffeeCheckout(code, {
        lotId: lot.id,
        quantity,
        campaignId,
        buyer: {
          fullName: buyer.fullName,
          email: buyer.email,
          phone: buyer.phone,
          address: buyer.address,
          city: buyer.city,
          department: buyer.department,
          ...(postalCode ? { postalCode } : {}),
        },
        ...(liveShipping && shippingOption
          ? { shippingQuoteToken: shippingOption.quoteToken }
          : {}),
        acceptPrivacy: true,
      });
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      if (err instanceof CoffeeApiError && err.code === 'CAMPAIGN_CLOSED') {
        setError(err.message);
        setCampaigns(null);
        setCampaignId(null);
        setChoosing(true);
      } else if (err instanceof CoffeeApiError && err.code === 'OUT_OF_STOCK') {
        setError(err.message);
        await load(false).catch(() => undefined);
      } else if (
        err instanceof CoffeeApiError &&
        (err.code === 'SHIPPING_QUOTE_INVALID' || err.code === 'SHIPPING_QUOTE_REQUIRED')
      ) {
        setError(err.message);
        setQuote({ status: 'idle' });
        setShippingOption(null);
      } else if (err instanceof CoffeeApiError && err.code === 'LOT_NOT_ON_SALE') {
        setError(err.message);
        await load(false).catch(() => undefined);
      } else {
        setError(
          err instanceof Error ? err.message : 'No pudimos abrir el pago. Inténtalo de nuevo.',
        );
      }
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--af-cream)] text-foreground">
      <PublicNavbar />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8 sm:px-6">
        {state.status === 'loading' && (
          <Skeleton className="h-96 w-full" data-testid="coffee-loading" />
        )}
        {state.status === 'not-found' && (
          <EmptyState
            title="Código no encontrado"
            description="Este código no corresponde a ningún café de AdoptaFácil. Revisa que la dirección sea la que está escrita bajo el QR de tu bolsa."
          />
        )}
        {state.status === 'error' && (
          <div className="flex flex-col items-center gap-4">
            <EmptyState
              title="No pudimos abrir esta página"
              description="Puede ser la conexión a internet. Inténtalo de nuevo en un momento."
            />
            <Button onClick={() => setAttempt((n) => n + 1)}>Intentar de nuevo</Button>
          </div>
        )}

        {offer && (
          <article className="space-y-6">
            <header className="space-y-2">
              <p className="text-sm font-bold uppercase tracking-wide text-[var(--af-teal-ink)]">
                Café de AdoptaFácil
              </p>
              <h1 className="text-3xl font-extrabold tracking-tight">{offer.productName}</h1>
              {offer.description && <p className="text-muted-foreground">{offer.description}</p>}
            </header>

            {!lot || lot.availableUnits === 0 ? (
              <section className="rounded-2xl border bg-background p-5">
                <h2 className="text-lg font-bold">Este café está agotado por ahora</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Cuando llegue el próximo lote podrás comprarlo aquí mismo, con este mismo QR.
                </p>
              </section>
            ) : offer.onlineCheckout === false ? (
              <section
                className="rounded-2xl border bg-background p-5"
                data-testid="coffee-offline"
              >
                <p className="text-2xl font-extrabold">{formatCop(lot.salePriceCop)}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {offer.presentationGrams} g · cada bolsa aporta{' '}
                  {formatCop(lot.contributionPerUnitCop)} a una campaña
                </p>
                <h2 className="mt-4 text-lg font-bold">El pago en línea se abre muy pronto</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Mientras tanto te lo vendemos por WhatsApp, con el mismo precio y el mismo aporte.
                </p>
                <a
                  className="mt-3 inline-flex rounded-full bg-[var(--af-teal-ink)] px-5 py-2 font-bold text-white"
                  href={officialWhatsappUrl(
                    `Hola, quiero comprar ${offer.productName} (lote ${lot.lotCode}).`,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  Pedir por WhatsApp
                </a>
              </section>
            ) : (
              <form className="space-y-6" onSubmit={submit} noValidate>
                <section className="rounded-2xl border bg-background p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-2xl font-extrabold">{formatCop(lot.salePriceCop)}</p>
                    <Badge variant="outline">Lote {lot.lotCode}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {offer.presentationGrams} g · quedan {lot.availableUnits}{' '}
                    {lot.availableUnits === 1 ? 'bolsa' : 'bolsas'}
                    {liveShipping
                      ? ' · envío calculado a tu ciudad'
                      : lot.shippingFeeCop > 0
                        ? ` · envío ${formatCop(lot.shippingFeeCop)}`
                        : ''}
                  </p>
                </section>

                <section className="rounded-2xl border border-[var(--af-teal-ink)]/30 bg-background p-5">
                  <h2 className="text-lg font-bold">
                    Cada bolsa aporta {formatCop(lot.contributionPerUnitCop)} a una campaña
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    AdoptaFácil entrega el 20 % del margen bruto de cada bolsa (precio de venta
                    menos precio de compra) a la campaña de protección animal que elijas.
                  </p>

                  {chosen && !choosing && (
                    <div className="mt-4 rounded-xl bg-[var(--af-cream)] p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold">{chosen.title}</p>
                        {chosen.id === linkedCampaignId ? (
                          <Badge data-testid="coffee-linked-campaign">La de tu enlace</Badge>
                        ) : (
                          chosen.id === lot.suggestedCampaign?.id && <Badge>Sugerida</Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{chosen.organizationName}</p>
                      <button
                        type="button"
                        className="mt-2 text-sm font-bold text-[var(--af-teal-ink)] hover:underline"
                        onClick={() => setChoosing(true)}
                      >
                        Elegir otra campaña
                      </button>
                    </div>
                  )}

                  {choosing && (
                    <fieldset className="mt-4 space-y-2">
                      <legend className="text-sm font-bold">¿Qué campaña quieres apoyar?</legend>
                      {!campaigns && <Skeleton className="h-24 w-full" />}
                      {campaigns?.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                          No hay campañas activas en este momento.
                        </p>
                      )}
                      {campaigns?.map((c) => (
                        <label
                          key={c.id}
                          className="flex cursor-pointer items-start gap-3 rounded-xl border bg-background p-3 has-[:checked]:border-[var(--af-teal-ink)]"
                        >
                          <input
                            type="radio"
                            name="campaign"
                            className="mt-1"
                            checked={campaignId === c.id}
                            onChange={() => {
                              setCampaignId(c.id);
                              setChoosing(false);
                            }}
                          />
                          <span>
                            <span className="block font-bold">
                              {c.title}
                              {c.id === lot.suggestedCampaign?.id && ' · sugerida'}
                            </span>
                            <span className="block text-sm text-muted-foreground">
                              {c.organizationName}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}
                </section>

                <section className="space-y-4 rounded-2xl border bg-background p-5">
                  <div className="flex items-center justify-between gap-4">
                    <label htmlFor="coffee-qty" className="font-bold">
                      Bolsas
                    </label>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        aria-label="Una bolsa menos"
                        disabled={quantity <= 1}
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                      >
                        −
                      </Button>
                      <output id="coffee-qty" className="w-8 text-center text-lg font-bold">
                        {quantity}
                      </output>
                      <Button
                        type="button"
                        variant="outline"
                        aria-label="Una bolsa más"
                        disabled={quantity >= maxUnits}
                        onClick={() => setQuantity((q) => Math.min(maxUnits, q + 1))}
                      >
                        +
                      </Button>
                    </div>
                  </div>
                  <dl className="space-y-1 text-sm">
                    {liveShipping && (
                      <div className="flex justify-between text-muted-foreground">
                        <dt>Envío</dt>
                        <dd data-testid="coffee-shipping-fee">
                          {shippingFee === null ? 'Calcúlalo abajo' : formatCop(shippingFee)}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <dt>Total a pagar</dt>
                      <dd className="text-lg font-extrabold" data-testid="coffee-total">
                        {formatCop(orderTotal(quantity, lot.salePriceCop, shippingFee ?? 0))}
                        {shippingFee === null ? ' + envío' : ''}
                      </dd>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <dt>Aporte de AdoptaFácil a tu campaña</dt>
                      <dd data-testid="coffee-contribution">
                        {formatCop(quantity * lot.contributionPerUnitCop)}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section className="space-y-3 rounded-2xl border bg-background p-5">
                  <h2 className="text-lg font-bold">¿A dónde te lo enviamos?</h2>
                  {FIELDS.map((field) => (
                    <div key={field.key} className="space-y-1">
                      <label htmlFor={`buyer-${field.key}`} className="text-sm font-medium">
                        {field.label}
                      </label>
                      <Input
                        id={`buyer-${field.key}`}
                        type={field.type ?? 'text'}
                        autoComplete={field.autoComplete}
                        required
                        value={buyer[field.key]}
                        onChange={(e) => setBuyer((b) => ({ ...b, [field.key]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label htmlFor="buyer-department" className="text-sm font-medium">
                        Departamento
                      </label>
                      <select
                        id="buyer-department"
                        autoComplete="address-level1"
                        required
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={buyer.department}
                        onChange={(e) => setBuyer((b) => ({ ...b, department: e.target.value }))}
                      >
                        <option value="">Elige…</option>
                        {COLOMBIA_DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="buyer-city" className="text-sm font-medium">
                        Ciudad o municipio
                      </label>
                      <Input
                        id="buyer-city"
                        autoComplete="address-level2"
                        required
                        value={buyer.city}
                        onChange={(e) => setBuyer((b) => ({ ...b, city: e.target.value }))}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="buyer-postalCode" className="text-sm font-medium">
                      Código postal <span className="text-muted-foreground">(opcional)</span>
                    </label>
                    <Input
                      id="buyer-postalCode"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={6}
                      aria-invalid={!postalOk}
                      value={buyer.postalCode ?? ''}
                      onChange={(e) =>
                        setBuyer((b) => ({ ...b, postalCode: e.target.value.replace(/\D/g, '') }))
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      Si no lo sabes, déjalo vacío: lo calculamos con tu ciudad.
                    </p>
                  </div>
                  {liveShipping && (
                    <ShippingOptions
                      state={quote}
                      selected={shippingOption?.quoteToken ?? null}
                      canQuote={canQuote}
                      onQuote={() => void runQuote()}
                      onSelect={setShippingOption}
                    />
                  )}
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={accepted}
                      onChange={(e) => setAccepted(e.target.checked)}
                    />
                    <span>
                      Autorizo a AdoptaFácil a usar estos datos solo para enviarme el café y el
                      comprobante, según la{' '}
                      <Link to="/legal/politica-de-datos" className="font-bold underline">
                        política de datos
                      </Link>
                      .
                    </span>
                  </label>
                </section>

                {error && (
                  <p
                    role="alert"
                    className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive"
                  >
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  disabled={busy || !campaignId || (liveShipping && !shippingOption)}
                >
                  {busy ? 'Abriendo el pago…' : 'Pagar con Mercado Pago'}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Te apartamos las bolsas {COFFEE_RESERVATION_MINUTES} minutos mientras pagas. El
                  pago lo recibe AdoptaFácil; al confirmarse te llega el comprobante por correo con
                  la campaña y el aporte.
                </p>
              </form>
            )}

            <section className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-background p-4">
                <p className="text-xl font-extrabold">{offer.impact.unitsSold}</p>
                <p className="text-xs text-muted-foreground">bolsas vendidas</p>
              </div>
              <div className="rounded-2xl bg-background p-4">
                <p className="text-xl font-extrabold">
                  {formatCop(offer.impact.contributionCommittedCop)}
                </p>
                <p className="text-xs text-muted-foreground">aporte comprometido</p>
              </div>
              <div className="rounded-2xl bg-background p-4">
                <p className="text-xl font-extrabold">
                  {formatCop(offer.impact.contributionDeliveredCop)}
                </p>
                <p className="text-xs text-muted-foreground">entregado a campañas</p>
              </div>
            </section>
          </article>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
