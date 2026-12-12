import { useState } from 'react';
import { MIN_DONATION_AMOUNT, type LegalAcceptanceItem } from '@adoptafacil/contracts';
import { Button, Input, cn } from '@adoptafacil/ui';
import {
  acceptancesFrom,
  type ConsentState,
  LegalConsentFields,
  requiredConsentsGiven,
} from '../../legal';
import { DonationBreakdown } from './donation-breakdown';
import { formatCop, safeBuildDonationBreakdown } from '../model/donation-breakdown-view';
import styles from './donate-form.module.scss';

/** Regex de validación LIVIANA en UI — el backend (zod, `.email()`) es la
 *  autoridad real; esto solo evita habilitar "Continuar" con algo obviamente
 *  incompleto. */
const EMAIL_LOOKS_VALID = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Montos sugeridos (COP): un toque y listo; siempre se puede escribir otro. */
const SUGGESTED_AMOUNTS = [20_000, 50_000, 100_000, 200_000] as const;

export interface DonateFormValues {
  intendedAmount: number;
  /** "¿Donar de forma anónima frente a la organización?" */
  anonymous: boolean;
  /** Solo presente cuando NO hay sesión (checkout de invitado): el nombre y
   *  correo capturados en el propio formulario. Con sesión, `DonatePage`
   *  arma el payer desde `useSession()` — este formulario no lo duplica. */
  guestPayer?: { fullName: string; email: string };
  /** Solo sin sesión: términos y autorización de datos aceptados en el
   *  formulario (con sesión ya se aceptaron al registrarse). */
  legalAcceptances?: LegalAcceptanceItem[];
  /** Solo si recibe una persona natural: el donante aceptó el aviso. */
  acknowledgedNaturalPersonRecipient?: boolean;
}

export interface DonateFormProps {
  organizationName: string;
  submitting?: boolean;
  /** Hay una sesión activa (Persona autenticada). `false` ⇒ checkout de
   *  invitado (requisito del cliente: donar nunca exige cuenta ni login) —
   *  el formulario pide nombre + correo y los exige antes de habilitar
   *  "Continuar". Con sesión, esos campos ni se muestran (se prellenan aparte). */
  hasSession: boolean;
  /**
   * La organización NO está formalizada (rescatista u hogar de paso): el
   * dinero llega a la persona responsable y no hay certificado tributario. Se
   * muestra un aviso y "Donar" exige marcar que se leyó (la API lo exige igual).
   */
  naturalPersonRecipient?: boolean;
  /**
   * "Donar" llama a `onDonate` directo (sin datos de tarjeta): la página crea
   * la donación. Un rechazo lo comunica la página (toast).
   */
  onDonate: (values: DonateFormValues) => Promise<void>;
}

/**
 * Formulario de donación (§M05, P1 + checkout de invitado). PRESENTACIONAL
 * (sin api/sesión real, recibe `hasSession` como prop) para poder testearlo directo.
 * Un solo paso: monto + total EN VIVO (misma cuenta que el backend, vía
 * `computeBreakdown`) + identidad de invitado si no hay sesión. "Donar" crea la
 * donación: nunca se piden datos de tarjeta en AdoptaFácil. El donante paga
 * exactamente lo que elige; AdoptaFácil no cobra comisión.
 * Lo PRIMERO que se pregunta es si la donación es con datos o anónima FRENTE A LA
 * ORGANIZACIÓN (con o sin sesión). Sin sesión y con datos, se exige nombre + correo
 * (checkout de invitado); si elige anónima, esos campos se omiten por completo.
 */
export function DonateForm({
  organizationName,
  submitting = false,
  hasSession,
  naturalPersonRecipient = false,
  onDonate,
}: DonateFormProps) {
  const [amountText, setAmountText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [consents, setConsents] = useState<ConsentState>({});
  const [naturalPersonAck, setNaturalPersonAck] = useState(false);

  const amount = Number.parseInt(amountText, 10);
  const preview = safeBuildDonationBreakdown(amount);
  // Anónima: el invitado no entrega nombre ni correo (no se pide ni se envía).
  const askGuestIdentity = !hasSession && !anonymous;
  const guestIdentityComplete =
    !askGuestIdentity || (guestName.trim().length > 0 && EMAIL_LOOKS_VALID.test(guestEmail.trim()));
  // Sin sesión, el invitado acepta términos y tratamiento de datos antes de pagar.
  const legalComplete = hasSession || requiredConsentsGiven('guest', consents);
  const noticeAccepted = !naturalPersonRecipient || naturalPersonAck;
  const canContinue =
    preview !== null && !submitting && guestIdentityComplete && legalComplete && noticeAccepted;

  const guestPayer = askGuestIdentity
    ? { fullName: guestName.trim(), email: guestEmail.trim() }
    : undefined;
  return (
    <div className={styles.form}>
      <div className={styles.amount}>
        <label className={styles.label} htmlFor="donation-amount">
          ¿Cuánto quieres donar? (COP)
        </label>
        <div className={styles.presets} role="group" aria-label="Montos sugeridos">
          {SUGGESTED_AMOUNTS.map((value) => (
            <button
              key={value}
              type="button"
              className={cn(styles.preset, amount === value && styles['preset--selected'])}
              aria-pressed={amount === value}
              onClick={() => setAmountText(String(value))}
              data-testid={`donation-preset-${value}`}
            >
              {formatCop(value)}
            </button>
          ))}
        </div>
        <Input
          id="donation-amount"
          inputMode="numeric"
          autoComplete="transaction-amount"
          placeholder="50000"
          aria-describedby={preview ? undefined : 'donation-amount-hint'}
          value={amountText}
          onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, ''))}
        />
        {preview ? (
          <DonationBreakdown intendedAmount={amount} organizationName={organizationName} />
        ) : (
          <p className={styles.hint} id="donation-amount-hint">
            Elige un monto o escribe otro (mínimo {formatCop(MIN_DONATION_AMOUNT)}).
          </p>
        )}
      </div>

      <fieldset className={styles.choice}>
        <legend className={styles.label}>¿Cómo quieres donar?</legend>
        <div className={styles.choice__options}>
          <label
            className={cn(styles.choice__option, !anonymous && styles['choice__option--selected'])}
          >
            <input
              type="radio"
              name="donation-visibility"
              className={styles.choice__input}
              checked={!anonymous}
              data-testid="donate-identified"
              onChange={() => setAnonymous(false)}
            />
            <span className={styles.choice__title}>Con mis datos</span>
            <span className={styles.choice__desc}>
              La organización sabrá quién dona y recibirás tu recibo por correo.
            </span>
          </label>
          <label
            className={cn(styles.choice__option, anonymous && styles['choice__option--selected'])}
          >
            <input
              type="radio"
              name="donation-visibility"
              className={styles.choice__input}
              checked={anonymous}
              data-testid="donate-anonymous"
              onChange={() => setAnonymous(true)}
            />
            <span className={styles.choice__title}>De forma anónima</span>
            <span className={styles.choice__desc}>
              La organización no verá tu identidad.
              {!hasSession && ' No te pediremos nombre ni correo, y no recibirás recibo.'}
            </span>
          </label>
        </div>
      </fieldset>

      {askGuestIdentity && (
        <>
          <label className={styles.label} htmlFor="donation-guest-name">
            Tu nombre
          </label>
          <Input
            id="donation-guest-name"
            data-testid="donation-guest-name"
            autoComplete="name"
            placeholder="Nombre y apellido"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
          />

          <label className={styles.label} htmlFor="donation-guest-email">
            Tu correo electrónico
          </label>
          <Input
            id="donation-guest-email"
            data-testid="donation-guest-email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            placeholder="tucorreo@ejemplo.com"
            value={guestEmail}
            onChange={(e) => setGuestEmail(e.target.value)}
          />
          <p className={styles.hint}>
            No necesitas una cuenta para donar. Usamos tu correo para enviarte el recibo.
          </p>
        </>
      )}

      {!hasSession && (
        <LegalConsentFields
          audience="guest"
          value={consents}
          onChange={setConsents}
          idPrefix="donation"
        />
      )}

      {naturalPersonRecipient && (
        <div
          className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-4 text-sm"
          role="note"
          aria-labelledby="donation-informal-title"
          data-testid="donation-informal-notice"
        >
          <p id="donation-informal-title" className="font-semibold text-foreground">
            {organizationName} aún no está formalizada
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              Es un rescatista u hogar de paso sin personería jurídica. Tu aporte llega directo a la
              cuenta de Mercado Pago de la persona responsable, no a una fundación ni a una empresa.
            </li>
            <li>
              Recibirás un comprobante de pago. No es un certificado de donación y no sirve para
              descontar impuestos.
            </li>
            <li>
              AdoptaFácil revisó la cédula de la persona responsable y registra cada aporte, pero no
              administra el dinero ni garantiza su uso. Revisa su portal y su libro de transparencia
              antes de donar.
            </li>
          </ul>
          <div className="flex items-start gap-2">
            <input
              id="donation-informal-ack"
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0"
              checked={naturalPersonAck}
              onChange={(e) => setNaturalPersonAck(e.target.checked)}
              data-testid="donation-informal-ack"
            />
            <label htmlFor="donation-informal-ack" className="text-foreground">
              Entiendo que dono a una persona natural, sin certificado tributario.
            </label>
          </div>
        </div>
      )}

      <p className={styles.hint}>
        Pagarás en la página segura de Mercado Pago, sin dar datos de tarjeta en AdoptaFácil. El
        dinero llega directo a la cuenta de{' '}
        {naturalPersonRecipient
          ? `la persona responsable de ${organizationName}`
          : organizationName}
        .
      </p>

      <Button
        disabled={!canContinue}
        onClick={() => {
          // Sin paso de tarjeta: la página crea la donación. Un
          // rechazo ya lo comunica la página (toast); aquí solo se evita el
          // "unhandled rejection".
          onDonate({
            intendedAmount: amount,
            anonymous,
            guestPayer,
            legalAcceptances: hasSession ? undefined : acceptancesFrom('guest', consents),
            ...(naturalPersonRecipient ? { acknowledgedNaturalPersonRecipient: true } : {}),
          }).catch(() => undefined);
        }}
      >
        {submitting ? 'Procesando…' : `Donar a ${organizationName}`}
      </Button>
    </div>
  );
}
