import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Role,
  type DonationCollectionBlocker,
  type DonationCollectionStatus,
  type MercadoPagoConnectStatusView,
} from '@adoptafacil/contracts';
import { Badge, buttonVariants, Card, CardContent, cn } from '@adoptafacil/ui';
import { useApiClient } from '../../../shell/api';
import { useSession } from '../../../shell/auth';
import { useFeature } from '../../../shell/capabilities';
import { onlinePaymentsEnabled } from '../../payments/lib/payment-provider';

/** ADR-PAG-003: se conecta desde la pestaña "Medios de pago", sin asistente. */
export const MERCADOPAGO_CONNECT_HREF = '/organizacion?tab=pagos';

/** Abre directo la subida de la cédula de la persona responsable en Documentos. */
export const RESPONSIBLE_ID_UPLOAD_HREF = '/organizacion/documentos?subir=legal_representative_id';

export interface PaymentsPendingStatusProps {
  /** El botón de siguiente paso (un enlace o un botón, según dónde se muestre). */
  action: ReactNode;
  /** Acción secundaria opcional. */
  secondary?: ReactNode;
}

/**
 * "Cobros pendientes de conexión" — un ESTADO, no un error: la organización
 * todavía no puede recibir donaciones en línea, todo lo demás funciona, y hay
 * un único siguiente paso claro.
 */
export function PaymentsPendingStatus({ action, secondary }: PaymentsPendingStatusProps) {
  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-4"
      data-testid="payments-pending-status"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="warning">Pendiente</Badge>
        <p className="font-semibold text-foreground">Cobros pendientes de conexión</p>
      </div>
      <p className="text-sm text-muted-foreground">
        Aún no puedes recibir donaciones en línea. Todo lo demás de AdoptaFácil funciona normal
        mientras tanto. Conectar tu cuenta de Mercado Pago toma un minuto: autorizas a AdoptaFácil
        en la página de Mercado Pago, sin compartir contraseñas ni llaves.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {action}
        {secondary}
      </div>
    </div>
  );
}

const COP = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

/** Por qué una cuenta conectada todavía no cobra, y el siguiente paso. */
const BLOCKED_COPY: Record<
  DonationCollectionBlocker,
  { text: (status: DonationCollectionStatus) => string; to?: string; cta?: string }
> = {
  not_approved: {
    text: () =>
      'Tu cuenta está conectada, pero AdoptaFácil aún no aprueba tu organización. Las donaciones se activan en cuanto la aprobemos.',
  },
  identity_unverified: {
    text: () =>
      'Tu cuenta está conectada. Como tu organización aún no está formalizada, sube la cédula de la persona responsable en Documentos: cuando la aprobemos, empiezas a recibir donaciones.',
    to: RESPONSIBLE_ID_UPLOAD_HREF,
    cta: 'Subir la cédula',
  },
  not_formal: {
    text: () =>
      'Tu cuenta está conectada, pero por ahora solo las organizaciones formalizadas reciben donaciones en línea.',
    to: '/organizacion/formalizacion',
    cta: 'Ver mi formalización',
  },
  monthly_cap_reached: {
    text: (status) =>
      `Llegaste al tope de ${COP.format(status.monthlyCap ?? 0)} en donaciones de este mes para organizaciones no formalizadas. Se reinicia el primer día del próximo mes; al formalizarte, el tope desaparece.`,
    to: '/organizacion/formalizacion',
    cta: 'Formalizar mi organización',
  },
};

export interface PaymentsActiveStatusProps {
  children?: ReactNode;
  /**
   * Lo que la API dice que la organización puede cobrar HOY (además de la
   * conexión). Sin este dato (API anterior) se asume que cobra, como antes.
   */
  donations?: DonationCollectionStatus;
}

/**
 * Cuenta conectada. Solo dice "Cobros activos" si la organización de verdad
 * puede abrir donaciones (aprobada; si no está formalizada, con la cédula del
 * responsable aprobada y por debajo del tope mensual). Si no, dice qué falta.
 */
export function PaymentsActiveStatus({ children, donations }: PaymentsActiveStatusProps) {
  if (donations && !donations.allowed) {
    const copy = BLOCKED_COPY[donations.blockedBy ?? 'not_approved'];
    return (
      <div className="flex flex-col gap-2" data-testid="payments-blocked-status">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning">Cobros en pausa</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{copy.text(donations)}</p>
        {copy.to && copy.cta && (
          <div>
            <Link to={copy.to} className={cn(buttonVariants({ size: 'sm', variant: 'outline' }))}>
              {copy.cta}
            </Link>
          </div>
        )}
        {children}
      </div>
    );
  }
  const naturalPerson = donations?.recipientKind === 'natural_person';
  return (
    <div className="flex flex-col gap-1" data-testid="payments-active-status">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="success">Cobros activos</Badge>
        <span className="text-sm text-muted-foreground">
          {naturalPerson
            ? 'Las donaciones llegan directo a la cuenta de Mercado Pago de la persona responsable.'
            : 'Las donaciones llegan directo a la cuenta de Mercado Pago de tu organización.'}
        </span>
      </div>
      {naturalPerson && donations?.monthlyCap !== undefined && (
        <p className="text-sm text-muted-foreground" data-testid="payments-informal-cap">
          Mientras no estés formalizada, cada donante ve un aviso antes de pagar y recibe un
          comprobante sin efecto tributario. Este mes llevas{' '}
          {COP.format(donations.receivedThisMonth ?? 0)} de un tope de{' '}
          {COP.format(donations.monthlyCap)}. Al formalizarte, el tope desaparece.
        </p>
      )}
      {children}
    </div>
  );
}

export interface PaymentsConnectionBannerProps {
  /** En Inicio no hace falta repetir "Cobros activos" cuando ya todo está bien
   *  (un cobro en pausa sí se muestra). */
  hideWhenConnected?: boolean;
}

/**
 * Aviso compacto del estado de cobros para el área de gestión (Inicio y
 * "Donaciones recibidas"). Con la pasarela activa, solo con el módulo de pagos
 * encendido y solo para Owner/Administrator (los únicos que pueden conectar
 * la cuenta). Si el estado no se puede consultar, no muestra nada: nunca un
 * error en una pantalla que no es de pagos.
 */
export function PaymentsConnectionBanner({ hideWhenConnected }: PaymentsConnectionBannerProps) {
  const client = useApiClient();
  const { hasAnyRole } = useSession();
  const paymentsOn = useFeature('payments');
  const canManage = hasAnyRole(Role.Owner, Role.Administrator);
  const enabled = paymentsOn && canManage && onlinePaymentsEnabled();
  const [status, setStatus] = useState<'loading' | 'connected' | 'pending' | 'hidden'>('loading');
  const [donations, setDonations] = useState<DonationCollectionStatus | undefined>(undefined);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    client
      .request<MercadoPagoConnectStatusView>('/org/mercadopago/status')
      .then((data) => {
        if (!active) return;
        setStatus(data?.connected ? 'connected' : 'pending');
        setDonations(data?.donations);
      })
      .catch(() => {
        if (active) setStatus('hidden');
      });
    return () => {
      active = false;
    };
  }, [client, enabled]);

  if (!enabled || status === 'loading' || status === 'hidden') return null;
  if (status === 'connected') {
    // Un cobro en pausa siempre se muestra: es lo que la organización debe resolver.
    const blocked = donations?.allowed === false;
    if (hideWhenConnected && !blocked) return null;
    return (
      <div className="mb-4">
        <PaymentsActiveStatus donations={donations} />
      </div>
    );
  }

  return (
    <Card className="mb-6">
      <CardContent className="pt-6">
        <PaymentsPendingStatus
          action={
            <Link
              to={MERCADOPAGO_CONNECT_HREF}
              className={cn(buttonVariants({ size: 'sm' }))}
              data-testid="payments-pending-action"
            >
              Empezar
            </Link>
          }
        />
      </CardContent>
    </Card>
  );
}
