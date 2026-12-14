import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LostFoundStatus,
  type LostFoundOwnerAction,
  type LostFoundReport,
} from '@adoptafacil/contracts';
import { Badge, Button, EmptyState, Skeleton, useToast } from '@adoptafacil/ui';
import { PageContainer, PageHeader } from '../../_layout';
import { ApiError, useApiClient } from '../../../shell/api';
import {
  STATUS_LABELS,
  daysLeft,
  isExpired,
  reportTitle,
  whereAndWhen,
} from '../model/lost-found-view';

const CONFIRM: Record<LostFoundOwnerAction, string> = {
  reunited: '¡Qué alegría! Marcamos el aviso como "volvió a casa" y borramos tu teléfono.',
  close: 'Cerramos el aviso: deja de verse y borramos tu teléfono.',
  renew: 'El aviso queda publicado 30 días más.',
};

/**
 * `/mis-avisos` (con sesión): los avisos que publicó esta cuenta (una persona,
 * o una fundación con los animales que recibió). Desde aquí se marca "volvió a
 * casa", se cierra o se renueva. La señal particular solo se ve aquí.
 */
export function MyLostFoundPage() {
  const client = useApiClient();
  const { toast } = useToast();
  const [reports, setReports] = useState<LostFoundReport[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    const rows = await client.request<LostFoundReport[]>('/lost-found/mine');
    setReports(Array.isArray(rows) ? rows : []);
  };

  useEffect(() => {
    let active = true;
    load()
      .then(() => active && setState('ready'))
      .catch(() => active && setState('error'));
    return () => {
      active = false;
    };
  }, [client]);

  const act = async (report: LostFoundReport, action: LostFoundOwnerAction) => {
    setBusy(report.id);
    try {
      await client.request(`/lost-found/${report.id}`, { method: 'PATCH', json: { action } });
      await load();
      toast({ title: CONFIRM[action] });
    } catch (error) {
      toast({
        title: 'No se pudo actualizar el aviso',
        description: error instanceof ApiError ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <PageContainer>
      <PageHeader
        title="Mis avisos"
        description="Animales perdidos o encontrados que publicaste."
        actions={
          <Link
            to="/perdidos/publicar"
            className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Publicar un aviso
          </Link>
        }
      />
      {state === 'loading' && <Skeleton className="h-40 w-full rounded-2xl" />}
      {state === 'error' && (
        <EmptyState title="No se pudo cargar" description="Inténtalo de nuevo en un momento." />
      )}
      {state === 'ready' && reports.length === 0 && (
        <EmptyState
          title="Aún no has publicado avisos"
          description="Si se te perdió un animal o encontraste uno, publícalo gratis."
        />
      )}
      <ul className="space-y-4">
        {reports.map((report) => {
          const expired = report.status === LostFoundStatus.Active && isExpired(report.expiresAt);
          return (
            <li
              key={report.id}
              data-testid="my-lost-found-item"
              className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 sm:flex-row"
            >
              {report.photos[0] && (
                <img
                  src={report.photos[0].url}
                  alt=""
                  className="h-28 w-full rounded-xl object-cover sm:w-36"
                />
              )}
              <div className="flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold">{reportTitle(report)}</h2>
                  <Badge>{expired ? 'Vencido' : STATUS_LABELS[report.status]}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">{whereAndWhen(report)}</p>
                {report.status === LostFoundStatus.Active && !expired && (
                  <p className="text-sm text-muted-foreground">
                    Vence en {daysLeft(report.expiresAt)} días.
                  </p>
                )}
                {report.privateDetail && (
                  <p className="text-sm">
                    <span className="font-semibold">Tu señal particular:</span>{' '}
                    {report.privateDetail}
                  </p>
                )}
                {report.status === LostFoundStatus.Hidden && (
                  <p className="text-sm text-destructive">
                    Está oculto mientras lo revisamos
                    {report.moderationReason ? `: ${report.moderationReason}` : ''}.
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-2">
                  {report.status === LostFoundStatus.Active && !expired && (
                    <Link
                      to={`/perdidos/${report.id}`}
                      className="rounded-lg border-2 border-border px-3 py-1.5 text-sm font-semibold hover:border-primary/60"
                    >
                      Ver y compartir
                    </Link>
                  )}
                  {report.status === LostFoundStatus.Active && (
                    <>
                      <Button
                        disabled={busy === report.id}
                        onClick={() => void act(report, 'reunited')}
                      >
                        {report.kind === 'lost' ? '¡Volvió a casa!' : 'Ya está con su familia'}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy === report.id}
                        onClick={() => void act(report, 'renew')}
                      >
                        Renovar 30 días
                      </Button>
                    </>
                  )}
                  {report.status !== LostFoundStatus.Closed && (
                    <Button
                      variant="ghost"
                      disabled={busy === report.id}
                      onClick={() => void act(report, 'close')}
                    >
                      Cerrar aviso
                    </Button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </PageContainer>
  );
}
