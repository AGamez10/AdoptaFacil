import { z } from 'zod';
import { LOST_FOUND_MAX_PHOTOS, LostFoundFlagReason, LostFoundKind } from '@adoptafacil/contracts';

/** Validación de Perdidos y encontrados. `.strict()` rechaza llaves
 *  desconocidas: nunca se aceptan estado, vigencia, reportes ni moderación
 *  desde el cliente. No existe campo de recompensa, a propósito. */

const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();

/** YYYY-MM-DD real, no futura (con un día de margen por la zona horaria). */
const happenedOn = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
    const now = Date.now();
    return (
      date.getTime() <= now + 24 * 60 * 60 * 1000 &&
      date.getTime() >= now - 365 * 24 * 60 * 60 * 1000
    );
  }, 'Fecha inválida');

export const createLostFoundReportSchema = z
  .object({
    kind: z.nativeEnum(LostFoundKind),
    species: z.enum(['dog', 'cat', 'other']),
    petName: optionalText(60),
    description: z.string().trim().min(10).max(600),
    privateDetail: optionalText(300),
    department: z.string().trim().min(2).max(80),
    city: z.string().trim().min(2).max(80),
    neighborhood: z.string().trim().min(2).max(120),
    happenedOn,
    photoRefs: z.array(z.string().min(1).max(300)).max(LOST_FOUND_MAX_PHOTOS).optional(),
    contactName: z.string().trim().min(2).max(80),
    contactPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,20}$/),
    consent: z.literal(true),
  })
  .strict();

export const lostFoundOwnerActionSchema = z
  .object({ action: z.enum(['reunited', 'close', 'renew']) })
  .strict();

export const flagLostFoundReportSchema = z
  .object({
    reason: z.nativeEnum(LostFoundFlagReason),
    note: optionalText(300),
  })
  .strict();

export const moderateLostFoundReportSchema = z
  .object({
    decision: z.enum(['hide', 'restore']),
    reason: optionalText(500),
  })
  .strict()
  .refine((value) => value.decision === 'restore' || Boolean(value.reason), {
    message: 'El motivo es obligatorio para ocultar.',
    path: ['reason'],
  });
