/**
 * Auditoría run-final M3 (seguimiento): lo que se reembolsó en parte de una
 * donación que sigue aprobada deja de contar. Una sola regla para resumen,
 * tablero, exportaciones e informes: el valor menos lo devuelto, nunca
 * negativo. (Una donación reversada por completo ya se excluye aparte.)
 */
export function keptAfterRefund(
  value: number,
  refund: { refundedAmount: number } | null | undefined,
): number {
  return Math.max(value - (refund?.refundedAmount ?? 0), 0);
}
