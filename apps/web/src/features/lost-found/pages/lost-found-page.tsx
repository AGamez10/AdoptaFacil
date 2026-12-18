import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LostFoundKind, type LostFoundReportPublic, type PetSpecies } from '@adoptafacil/contracts';
import { EmptyState, Skeleton } from '@adoptafacil/ui';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import { listPublicLostFound } from '../api/public-lost-found';
import { LostFoundCard } from '../components/lost-found-card';
import { SPECIES_LABELS } from '../model/lost-found-view';

type ListState = 'loading' | 'ready' | 'error';
type Tab = 'lost' | 'found' | 'reunited';
const PAGE_SIZE = 24;

const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'lost', label: 'Perdidos' },
  { value: 'found', label: 'Encontrados' },
  { value: 'reunited', label: 'Volvieron a casa' },
];

const SPECIES: PetSpecies[] = ['dog', 'cat', 'other'];

/**
 * `/perdidos` — avisos PÚBLICOS de animales perdidos y encontrados, sin
 * sesión. Pensado para la noche de la pólvora: buscar por ciudad, ver fotos
 * grandes y publicar en un minuto. Publicar y ver el contacto piden cuenta.
 */
export function LostFoundPage() {
  const [items, setItems] = useState<LostFoundReportPublic[]>([]);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<ListState>('loading');
  const [tab, setTab] = useState<Tab>('lost');
  const [species, setSpecies] = useState<PetSpecies | 'all'>('all');
  const [cityInput, setCityInput] = useState('');
  const [city, setCity] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    listPublicLostFound({
      limit: PAGE_SIZE,
      offset,
      ...(tab === 'reunited'
        ? { reunited: true }
        : { kind: tab === 'lost' ? LostFoundKind.Lost : LostFoundKind.Found }),
      ...(species !== 'all' ? { species } : {}),
      ...(city ? { city } : {}),
      signal: controller.signal,
    })
      .then((page) => {
        setItems((previous) => (offset === 0 ? page.items : [...previous, ...page.items]));
        setTotal(page.total);
        setState('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('error');
      });
    return () => controller.abort();
  }, [tab, species, city, offset]);

  const resetTo = (apply: () => void) => {
    setOffset(0);
    apply();
  };

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    resetTo(() => setCity(cityInput.trim()));
  };

  const pill = (active: boolean) =>
    `inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2 text-sm font-semibold transition ${
      active
        ? 'border-primary bg-primary/10 text-foreground'
        : 'border-border bg-card text-foreground hover:border-primary/60'
    }`;

  const countLabel =
    tab === 'reunited'
      ? `${total} ${total === 1 ? 'reencuentro' : 'reencuentros'}`
      : `${total} ${total === 1 ? 'aviso' : 'avisos'}`;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <PublicNavbar />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-wide text-primary">
              Perdidos y encontrados
            </p>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
              Ayudemos a que vuelvan a casa
            </h1>
            <p className="max-w-2xl text-muted-foreground">
              Con la pólvora muchos perros y gatos se asustan y se pierden. Publica gratis, busca
              por ciudad y comparte. Tu teléfono nunca queda a la vista de cualquiera.
            </p>
          </div>
          <Link
            to="/perdidos/publicar"
            className="shrink-0 rounded-xl bg-primary px-5 py-3 text-center font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Publicar un aviso
          </Link>
        </header>

        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Tipo de aviso">
          {TABS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => resetTo(() => setTab(item.value))}
              aria-pressed={tab === item.value}
              className={pill(tab === item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={onSearch}
          className="mb-4 flex max-w-xl overflow-hidden rounded-xl border-2 border-border bg-card focus-within:border-primary"
        >
          <label htmlFor="lost-found-city" className="sr-only">
            Ciudad
          </label>
          <input
            id="lost-found-city"
            value={cityInput}
            onChange={(event) => setCityInput(event.target.value)}
            placeholder="Escribe tu ciudad, por ejemplo Cali"
            className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base outline-none"
          />
          <button
            type="submit"
            className="bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Buscar
          </button>
        </form>

        <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Especie">
          <button
            type="button"
            onClick={() => resetTo(() => setSpecies('all'))}
            aria-pressed={species === 'all'}
            className={pill(species === 'all')}
          >
            Todos
          </button>
          {SPECIES.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => resetTo(() => setSpecies(value))}
              aria-pressed={species === value}
              className={pill(species === value)}
            >
              {SPECIES_LABELS[value]}
            </button>
          ))}
        </div>

        {state !== 'error' && (offset > 0 || state === 'ready') && (
          <p className="mb-4 text-sm text-muted-foreground" aria-live="polite">
            {countLabel}
            {city ? ` en ${city}` : ''}
          </p>
        )}

        {state === 'loading' && offset === 0 && <Skeleton className="h-72 w-full rounded-2xl" />}
        {state === 'error' && (
          <EmptyState title="No se pudo cargar" description="Inténtalo de nuevo en un momento." />
        )}
        {state === 'ready' && items.length === 0 && (
          <EmptyState
            title={
              tab === 'reunited'
                ? 'Aún no hay reencuentros aquí'
                : 'No hay avisos con estos filtros'
            }
            description={
              city
                ? 'Prueba con otra ciudad, o publica el tuyo para que más gente lo vea.'
                : 'Publica el tuyo: cada aviso compartido acerca a un animal a su casa.'
            }
          />
        )}
        {items.length > 0 && (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((report) => (
              <LostFoundCard key={report.id} report={report} />
            ))}
          </div>
        )}
        {state === 'ready' && items.length < total && (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => setOffset(items.length)}
              className="rounded-xl border-2 border-border bg-card px-5 py-2 font-semibold hover:border-primary/60"
            >
              Ver más
            </button>
          </div>
        )}

        <section className="mt-12 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl bg-brand-coral/15 p-6">
            <h2 className="text-xl font-bold">Si tu mascota se perdió</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              <li>Busca cerca: muchos se esconden asustados a pocas cuadras.</li>
              <li>Publica el aviso con una foto clara y la zona donde se perdió.</li>
              <li>Descarga el cartel y compártelo en tus grupos de WhatsApp del barrio.</li>
            </ol>
          </div>
          <div className="rounded-2xl bg-brand-teal/15 p-6">
            <h2 className="text-xl font-bold">¿Eres fundación, refugio o rescatista?</h2>
            <p className="mt-2 text-sm">
              Publica gratis los animales que recibes estos días para que sus familias los
              encuentren, y gestiona adopciones, donaciones y tu página web en un solo lugar.
            </p>
            <Link
              to="/register"
              className="mt-4 inline-block rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Registrar mi organización gratis
            </Link>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
