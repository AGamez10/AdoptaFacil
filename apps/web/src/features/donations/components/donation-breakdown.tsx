import { cn } from '@adoptafacil/ui';
import { buildDonationBreakdown, formatCop } from '../model/donation-breakdown-view';
import styles from './donation-breakdown.module.scss';

/**
 * Por debajo de este monto el cargo fijo de Mercado Pago se lleva la mayor
 * parte de la donación, así que se avisa más claro. Es solo un umbral de
 * presentación: no cambia el mínimo (`MIN_DONATION_AMOUNT`) ni el cobro, y no
 * se estima la tarifa (la fija Mercado Pago sobre la cuenta de la organización).
 */
export const SMALL_DONATION_NOTICE_BELOW = 10_000;

export interface DonationBreakdownProps {
  intendedAmount: number;
  organizationName: string;
}

/**
 * Lo que paga la Persona, que se muestra ANTES de pagar (§M05, P1). Las cifras
 * vienen ÍNTEGRAS de `computeBreakdown` (vía el view-model). AdoptaFácil no
 * cobra comisión y no inventa la tarifa de Mercado Pago: esa la fija Mercado
 * Pago sobre la cuenta de la organización.
 */
export function DonationBreakdown({ intendedAmount, organizationName }: DonationBreakdownProps) {
  const { lines } = buildDonationBreakdown(intendedAmount);
  return (
    <dl className={styles.breakdown} data-testid="donation-breakdown">
      {lines.map((line) => (
        <div
          key={line.key}
          className={cn(
            styles.breakdown__line,
            line.emphasis && styles['breakdown__line--emphasis'],
          )}
        >
          <dt>{line.label}</dt>
          <dd data-testid={`breakdown-${line.key}`}>{formatCop(line.amount)}</dd>
        </div>
      ))}
      <p className={styles.breakdown__note} data-testid="breakdown-note">
        AdoptaFácil no cobra comisión por tu donación. Tu pago va directo a la cuenta de Mercado
        Pago de {organizationName}; Mercado Pago le descuenta a la organización su propia tarifa: un
        porcentaje más un cargo fijo por cada pago, con su IVA.
      </p>
      {intendedAmount < SMALL_DONATION_NOTICE_BELOW && (
        <p
          className={cn(styles.breakdown__note, styles['breakdown__note--warn'])}
          role="note"
          data-testid="breakdown-small-note"
        >
          Con montos pequeños, el cargo fijo de Mercado Pago se lleva casi toda la donación y a{' '}
          {organizationName} le llega muy poco. Cada peso cuenta: si puedes, dona{' '}
          {formatCop(SMALL_DONATION_NOTICE_BELOW)} o más, o junta varias donaciones en una.
        </p>
      )}
    </dl>
  );
}
