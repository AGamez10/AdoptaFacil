import { z } from 'zod';
import { MAX_DONATION_AMOUNT, MIN_DONATION_AMOUNT } from '@adoptafacil/contracts';
import { legalAcceptancesSchema } from '../../core/legal/legal.schemas';

/** Runtime validation for M05 donations (T-050). `.strict()` rejects unknown keys
 *  so no extra field (e.g. a client-supplied breakdown) can be smuggled in — the
 *  API is the sole authority on the money math (computeBreakdown). */

const uuid = z.string().guid();

/** Pesos enteros COP, positivos, entre el mínimo (P1) y el máximo (PAY-3). */
const pesos = z
  .number()
  .int('El monto debe ser un número entero de pesos.')
  .min(MIN_DONATION_AMOUNT, `El monto mínimo es ${MIN_DONATION_AMOUNT} COP.`)
  .max(MAX_DONATION_AMOUNT, 'El monto es demasiado alto. Revisa los ceros.');

const donorSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().toLowerCase().email().max(320).optional(),
    documentId: z.string().trim().max(40).optional(),
  })
  .strict();

const conceptSchema = z
  .object({
    kind: z.enum(['organization', 'animal', 'campaign']),
    id: uuid,
  })
  .strict();

export const createDonationSchema = z
  .object({
    organizationId: uuid,
    intendedAmount: pesos,
    concept: conceptSchema.optional(),
    payer: donorSchema.optional(),
    // Auditoría run-4 F5: los prefijos de las llaves que genera el servidor
    // (apadrinamiento, guardería) no se aceptan en una donación.
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(200)
      .refine((key) => !/^(sponsorship|custody)[:-]/i.test(key), {
        message: 'idempotencyKey uses a reserved prefix',
      }),
    anonymous: z.boolean().optional().default(false),
    // Términos + autorización de datos de un donante invitado; el servicio los
    // exige cuando no hay sesión (ver DonationsService.create).
    legalAcceptances: legalAcceptancesSchema.optional(),
    // Aviso "recibe una persona natural": el servicio lo exige en `true`
    // cuando la organización no está formalizada.
    acknowledgedNaturalPersonRecipient: z.boolean().optional(),
  })
  .strict();
