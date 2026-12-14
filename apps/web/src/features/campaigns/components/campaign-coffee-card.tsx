import { useEffect, useState } from 'react';
import { COFFEE_CAMPAIGN_QUERY_PARAM, type CampaignCoffeeSummary } from '@adoptafacil/contracts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@adoptafacil/ui';
import { useApiClient } from '../../../shell/api';
import { QrSharePanel } from '../../portals/components/qr-share-panel';
import { formatCop } from '../model/campaigns-view';

export interface CampaignCoffeeCardProps {
  campaignId: string;
  campaignTitle: string;
}

/** `/cafe?campana=<id>`: la tienda con esta campaña ya escogida. */
export function campaignCoffeeUrl(origin: string, campaignId: string): string {
  return `${origin}/cafe?${COFFEE_CAMPAIGN_QUERY_PARAM}=${encodeURIComponent(campaignId)}`;
}

/**
 * "Vende café para esta campaña": el link y el QR con los que la fundación
 * vende el café de AdoptaFácil a sus seguidores (cada bolsa aporta a esta
 * campaña), y lo que el café le ha dejado hasta hoy. Los totales salen de
 * `GET /campaigns/:id/coffee`; si no cargan, el link y el QR siguen sirviendo.
 */
export function CampaignCoffeeCard({ campaignId, campaignTitle }: CampaignCoffeeCardProps) {
  const client = useApiClient();
  const [summary, setSummary] = useState<CampaignCoffeeSummary | null>(null);

  useEffect(() => {
    let active = true;
    setSummary(null);
    client
      .request<CampaignCoffeeSummary>(`/campaigns/${encodeURIComponent(campaignId)}/coffee`)
      .then((data) => {
        if (active && data && typeof data.bagsSold === 'number') setSummary(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client, campaignId]);

  return (
    <Card data-testid="campaign-coffee-card">
      <CardHeader>
        <CardTitle>Vende café para esta campaña</CardTitle>
        <CardDescription>
          Comparte este enlace o este QR con tus seguidores. Cada bolsa de café de AdoptaFácil que
          compren con él aporta a esta campaña, sin que tú tengas que vender ni enviar nada.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {summary && (
          <dl className="grid gap-3 sm:grid-cols-3" data-testid="campaign-coffee-summary">
            <div className="rounded-lg border p-3">
              <dt className="text-sm text-muted-foreground">Bolsas vendidas</dt>
              <dd className="text-2xl font-bold">{summary.bagsSold}</dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-sm text-muted-foreground">Aporte para la campaña</dt>
              <dd className="text-2xl font-bold">{formatCop(summary.contributionCommittedCop)}</dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-sm text-muted-foreground">Ya entregado</dt>
              <dd className="text-2xl font-bold">{formatCop(summary.contributionDeliveredCop)}</dd>
              {summary.contributionPendingCop > 0 && (
                <p className="text-xs text-muted-foreground">
                  Por entregar: {formatCop(summary.contributionPendingCop)}
                </p>
              )}
            </div>
          </dl>
        )}
        <QrSharePanel
          url={campaignCoffeeUrl(window.location.origin, campaignId)}
          fileName={`qr-cafe-campana-${campaignId.slice(0, 8)}`}
          alt={`Código QR para comprar café que apoya la campaña ${campaignTitle}`}
        >
          <p className="text-sm text-muted-foreground">
            Quien lo abre llega a la tienda del café con esta campaña ya escogida. Puedes ponerlo en
            tu biografía de Instagram, en tus historias o imprimirlo en tu punto de adopción.
          </p>
        </QrSharePanel>
      </CardContent>
    </Card>
  );
}
