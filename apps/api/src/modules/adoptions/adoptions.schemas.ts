import { z } from 'zod';
import {
  ADOPTER_DOCUMENT_TYPES,
  ADOPTION_ALLERGY_ANSWERS,
  ADOPTION_CARE_COMMITMENTS,
  ADOPTION_HOURS_ALONE,
  ADOPTION_HOUSING_TENURES,
  ADOPTION_HOUSING_TYPES,
  ADOPTION_HOW_HEARD,
  ADOPTION_MESSAGE_MIN_LENGTH,
  ADOPTION_MONTHLY_BUDGETS,
  ADOPTION_PETS_STERILIZED,
  ADOPTION_STATUSES,
  ADOPTION_YES_NO_UNKNOWN,
} from '@adoptafacil/contracts';

/** Runtime validation for M04 adoption requests (T-028a). `.strict()` rejects
 *  unknown keys so no extra field can be smuggled in. */

const uuid = z.string().guid();

const applicantSchema = z
  .object({
    fullName: z.string().trim().min(1).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    phone: z.string().trim().max(30).optional(),
  })
  .strict();

const animalSnapshotSchema = z
  .object({
    animalId: uuid,
    name: z.string().trim().min(1).max(200),
    species: z.enum(['dog', 'cat', 'other']),
    photoUrl: z.string().trim().url().max(2000).optional(),
  })
  .strict();

const oneOf = <T extends string>(values: readonly T[]) => z.enum(values as unknown as [T, ...T[]]);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();

/**
 * Cuestionario estándar de evaluación (RF10). Solo lo pertinente para evaluar
 * (Ley 1581, minimización); las respuestas condicionales se exigen únicamente
 * cuando aplican y se descartan cuando no (no se guarda lo que no se pidió).
 * La versión del cuestionario y la hora de la autorización las fija la API.
 */
export const adoptionQuestionnaireSchema = z
  .object({
    documentType: oneOf(ADOPTER_DOCUMENT_TYPES),
    city: shortText(120),
    howHeard: oneOf(ADOPTION_HOW_HEARD),
    howHeardDetail: optionalText(200),
    reference: z
      .object({
        fullName: shortText(200),
        relationship: shortText(80),
        phone: z
          .string()
          .trim()
          .regex(/^[+\d][\d\s()-]{6,29}$/, 'Teléfono de la referencia no válido'),
      })
      .strict(),
    referenceInformed: z.literal(true),
    housingType: oneOf(ADOPTION_HOUSING_TYPES),
    housingTenure: oneOf(ADOPTION_HOUSING_TENURES),
    landlordAllowsPets: oneOf(ADOPTION_YES_NO_UNKNOWN).optional(),
    householdSize: z.number().int().min(1).max(30),
    hasChildren: z.boolean(),
    childrenAges: optionalText(100),
    householdAgrees: z.boolean(),
    allergies: oneOf(ADOPTION_ALLERGY_ANSWERS).optional(),
    enoughSpace: z.boolean(),
    sleepingPlace: shortText(300),
    hoursAlonePerDay: oneOf(ADOPTION_HOURS_ALONE),
    hasCurrentPets: z.boolean(),
    currentPets: optionalText(500),
    currentPetsSterilized: oneOf(ADOPTION_PETS_STERILIZED).optional(),
    hadPetsBefore: z.boolean(),
    previousPetsOutcome: optionalText(1000),
    expectedLifespanYears: z.number().int().min(0).max(40),
    fiveYearPlan: shortText(1000),
    behaviorPlan: shortText(1000),
    careCommitments: z.array(oneOf(ADOPTION_CARE_COMMITMENTS)).max(20),
    monthlyBudget: oneOf(ADOPTION_MONTHLY_BUDGETS),
    canCoverCosts: z.boolean(),
    willSterilize: z.boolean(),
    acceptsFollowUp: z.boolean(),
    dataProcessingAuthorized: z.literal(true),
  })
  .strict()
  .superRefine((q, ctx) => {
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    need(
      q.housingTenure !== 'rented' || q.landlordAllowsPets !== undefined,
      'landlordAllowsPets',
      'Indica si el arrendador acepta mascotas',
    );
    need(
      !q.hasCurrentPets || Boolean(q.currentPets),
      'currentPets',
      'Cuéntanos qué animales tienes',
    );
    need(
      !q.hasCurrentPets || q.currentPetsSterilized !== undefined,
      'currentPetsSterilized',
      'Indica si tus animales están esterilizados',
    );
    need(
      !q.hadPetsBefore || Boolean(q.previousPetsOutcome),
      'previousPetsOutcome',
      'Cuéntanos qué pasó con tus animales anteriores',
    );
    need(
      q.howHeard !== 'other' || Boolean(q.howHeardDetail),
      'howHeardDetail',
      'Cuéntanos cómo te enteraste',
    );
  })
  .transform((q) => ({
    ...q,
    careCommitments: [...new Set(q.careCommitments)],
    // Minimización: lo que no aplica no se guarda.
    howHeardDetail: q.howHeardDetail || undefined,
    landlordAllowsPets: q.housingTenure === 'rented' ? q.landlordAllowsPets : undefined,
    childrenAges: q.hasChildren ? q.childrenAges || undefined : undefined,
    currentPets: q.hasCurrentPets ? q.currentPets : undefined,
    currentPetsSterilized: q.hasCurrentPets ? q.currentPetsSterilized : undefined,
    previousPetsOutcome: q.hadPetsBefore ? q.previousPetsOutcome : undefined,
  }));

export const createAdoptionRequestSchema = z
  .object({
    animalId: uuid,
    organizationId: uuid,
    animalSnapshot: animalSnapshotSchema,
    applicant: applicantSchema,
    // RF10: mensaje mínimo argumentado (no un clic).
    message: z.string().trim().min(ADOPTION_MESSAGE_MIN_LENGTH).max(5000),
    questionnaire: adoptionQuestionnaireSchema,
  })
  .strict()
  .refine((d) => d.animalSnapshot.animalId === d.animalId, {
    message: 'animalSnapshot.animalId must match animalId',
    path: ['animalSnapshot', 'animalId'],
  });

export const transitionAdoptionRequestSchema = z
  .object({
    targetStatus: z.enum(ADOPTION_STATUSES as unknown as [string, ...string[]]),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict();
