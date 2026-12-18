import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LostFoundStatus,
  type LostFoundModerationItem,
  type LostFoundReportsPage,
} from '@adoptafacil/contracts';
import { Badge, Button, EmptyState, Input, Skeleton, useToast } from '@adoptafacil/ui';
import { PageContainer, PageHeader } from '../../_layout';
import { useApiClient } from '../../../shell/api';
import {
  FLAG_REASON_LABELS,
  STATUS_LABELS,
  reportTitle,
  whereAndWhen,
} from '../model/lost-found-view';

type Filter = 'review' | LostFoundStatus.Hidden | LostFoundStatus.Active;

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'review', label: 'Por revisar' },
  { value: LostFoundStatus.Hidden, label: 'Ocultos' },
  { value: LostFoundStatus.Active, label: 'Publicados' },
];

/**
 * `/plataforma/perdidos`: avisos reportados por la comunidad u ocultos. Con 3
 * reportes un aviso se oculta solo; aquí el equipo lo restaura o lo deja
 * oculto con un motivo. Nunca se ve el teléfono. Cada decisión queda auditada.
 */
export function LostFoundModerationPage() {
  const client = useApiClient();
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>('review');
  const [items, setItems] = useState<LostFoundModerationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    const qs = filter === 'review' ? '' : `status=${filter}&`;
    const page = await client.request<Partial<LostFoundReportsPage<LostFoundModerationItem>>>(
      `/platform/lost-found?${qs}limit=50`,
    );
    setItems(Array.isArray(page?.items) ? page.items : []);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load()
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, filter]);

  const decide = async (id: string, decision: 'hide' | 'restore') => {
    const reason = reasons[id]?.trim();
    if (decision === 'hide' && !reason) {
      toast({ title: 'Escribe el motivo para ocultar', variant: 'destructive' });
      return;
    }
    setBusy(id);
    try {
      await client.request(`/platform/lost-found/${id}/moderate`, {
        method: 'PATCH',
        json: { decision, ...(reason ? { reason } : {}) },
      });
      await load();
    } catch (error) {
      toast({
        title: 'No se pudo aplicar la decisión',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  const tabClass = (active: boolean) =>
    `rounded-lg px-4 py-2 text-sm font-semibold ${active ? 'bg-primary text-primary-foreground' : 'bg-muted'}`;

  return (
    <PageContainer>
      <PageHeader
        title="Perdidos y encontrados"
        description="Avisos reportados por la comunidad. Con 3 reportes se ocultan solos hasta que los revises."
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={tabClass(filter === option.value)}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {loading && <Skeleton className="h-40 w-full rounded-2xl" />}
      {!loading && items.length === 0 && (
        <EmptyState title="Nada por revisar" description="No hay avisos en esta lista." />
      )}
      <ul className="space-y-4">
        {items.map((item) => (
          <li
            key={item.id}
            data-testid="lost-found-moderation-item"
            className="space-y-2 rounded-2xl border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold">{reportTitle(item)}</h2>
              <Badge>{STATUS_LABELS[item.moderationStatus]}</Badge>
              <Badge>{item.flagCount} reportes</Badge>
              {item.status === LostFoundStatus.Active && (
                <Link to={`/perdidos/${item.id}`} className="text-sm underline">
                  Ver aviso
                </Link>
              )}
            </div>
            <p className="text-sm text-muted-foreground">{whereAndWhen(item)}</p>
            <p className="text-sm">{item.description}</p>
            {item.flagReasons.length > 0 && (
              <p className="text-sm">
                <span className="font-semibold">Motivos:</span>{' '}
                {item.flagReasons.map((r) => FLAG_REASON_LABELS[r]).join(' · ')}
              </p>
            )}
            {item.moderationReason && (
              <p className="text-sm text-muted-foreground">
                Motivo actual: {item.moderationReason}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Input
                aria-label="Motivo"
                placeholder="Motivo (obligatorio para ocultar)"
                value={reasons[item.id] ?? ''}
                onChange={(event) => setReasons({ ...reasons, [item.id]: event.target.value })}
                className="min-w-56 flex-1"
              />
              {item.moderationStatus === LostFoundStatus.Hidden ? (
                <Button disabled={busy === item.id} onClick={() => void decide(item.id, 'restore')}>
                  Restaurar
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy === item.id}
                  onClick={() => void decide(item.id, 'hide')}
                >
                  Ocultar
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </PageContainer>
  );
}
