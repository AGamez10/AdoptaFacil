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
  ADOPTION_YES_NO_UNKNOWN,
} from '@adoptafacil/contracts';
import {
  EMPTY_QUESTIONNAIRE,
  QUESTIONNAIRE_FIELD_ORDER,
  type QuestionnaireDraft,
  type QuestionnaireErrors,
  type QuestionnaireField,
} from './adoption-questionnaire-form';

/**
 * Asistente por pasos de la solicitud de adopción. Solo ORGANIZA en pantalla
 * los mismos campos de siempre: la validación sigue siendo
 * `validateQuestionnaire` (calcada de la API) y el envío sigue siendo
 * `toQuestionnaireInput`; aquí no hay reglas de negocio nuevas.
 */

/** Campos de contacto y motivación que viven fuera del cuestionario. */
export type ContactField = 'fullName' | 'email' | 'phone' | 'message';
export type WizardField = ContactField | QuestionnaireField;
export type WizardErrors = Partial<Record<WizardField, string>>;

export type WizardStepId =
  'about' | 'reference' | 'home' | 'family' | 'experience' | 'motivation' | 'care' | 'review';

export interface WizardStep {
  id: WizardStepId;
  /** Nombre corto para la barra de progreso y la lista de pasos. */
  label: string;
  /** Campos que se responden en este paso, en orden de pantalla. */
  fields: readonly WizardField[];
}

export const WIZARD_STEPS: readonly WizardStep[] = [
  {
    id: 'about',
    label: 'Sobre ti',
    fields: ['fullName', 'email', 'phone', 'documentType', 'city', 'howHeard', 'howHeardDetail'],
  },
  {
    id: 'reference',
    label: 'Tu referencia',
    fields: ['referenceName', 'referenceRelationship', 'referencePhone', 'referenceInformed'],
  },
  {
    id: 'home',
    label: 'Tu hogar',
    fields: [
      'housingType',
      'housingTenure',
      'landlordAllowsPets',
      'householdSize',
      'enoughSpace',
      'sleepingPlace',
    ],
  },
  {
    id: 'family',
    label: 'Familia y rutina',
    fields: ['hasChildren', 'childrenAges', 'householdAgrees', 'allergies', 'hoursAlonePerDay'],
  },
  {
    id: 'experience',
    label: 'Experiencia',
    fields: [
      'hasCurrentPets',
      'currentPets',
      'currentPetsSterilized',
      'hadPetsBefore',
      'previousPetsOutcome',
    ],
  },
  {
    id: 'motivation',
    label: 'Motivación',
    fields: ['message', 'expectedLifespanYears', 'fiveYearPlan', 'behaviorPlan'],
  },
  {
    id: 'care',
    label: 'Cuidados',
    fields: [
      'careCommitments',
      'monthlyBudget',
      'canCoverCosts',
      'willSterilize',
      'acceptsFollowUp',
    ],
  },
  {
    id: 'review',
    label: 'Revisar y enviar',
    fields: ['dataProcessingAuthorized'],
  },
];

export const REVIEW_STEP_INDEX = WIZARD_STEPS.length - 1;

/** Orden global de pantalla (para llevar el foco al primer error). */
export const WIZARD_FIELD_ORDER: readonly WizardField[] = WIZARD_STEPS.flatMap((s) => s.fields);

/** Índice del paso donde se responde un campo (-1 si ninguno, cosa que una
 *  prueba impide: todo campo del cuestionario tiene su paso). */
export function stepIndexOf(field: WizardField): number {
  return WIZARD_STEPS.findIndex((s) => s.fields.includes(field));
}

/** Errores de los campos de un paso. */
export function errorsForStep(stepIndex: number, errors: WizardErrors): WizardErrors {
  const step = WIZARD_STEPS[stepIndex];
  const out: WizardErrors = {};
  if (!step) return out;
  for (const f of step.fields) if (errors[f]) out[f] = errors[f];
  return out;
}

/** Primer campo con error de un paso, en orden de pantalla. */
export function firstErrorInStep(stepIndex: number, errors: WizardErrors): WizardField | undefined {
  return WIZARD_STEPS[stepIndex]?.fields.find((f) => errors[f]);
}

/** Primer paso con algo pendiente (o -1 si todo está listo). */
export function firstInvalidStep(errors: WizardErrors): number {
  return WIZARD_STEPS.findIndex((s) => s.fields.some((f) => errors[f]));
}

export interface ContactDraft {
  fullName: string;
  email: string;
  phone: string;
  message: string;
}

export function messageRemaining(message: string): number {
  return Math.max(0, ADOPTION_MESSAGE_MIN_LENGTH - message.trim().length);
}

/** Errores de todo el asistente: contacto + motivación + cuestionario. */
export function wizardErrors(
  contact: ContactDraft,
  questionnaireErrors: QuestionnaireErrors,
  contactErrors: { fullName?: string; email?: string },
): WizardErrors {
  const remaining = messageRemaining(contact.message);
  return {
    ...questionnaireErrors,
    ...(contactErrors.fullName ? { fullName: contactErrors.fullName } : {}),
    ...(contactErrors.email ? { email: contactErrors.email } : {}),
    ...(remaining > 0
      ? {
          message: `Cuéntanos un poco más: faltan ${remaining} caracteres (mínimo ${ADOPTION_MESSAGE_MIN_LENGTH}).`,
        }
      : {}),
  };
}

// --- Borrador -----------------------------------------------------------------

/**
 * Borrador del asistente en `sessionStorage`: sobrevive a recargar la página,
 * a la ventana de "completa tu perfil" o a ir y volver a la ficha del animal
 * en la misma pestaña, y se borra solo al cerrarla (equipos compartidos). Es
 * de la persona y del animal: otra cuenta en la misma pestaña no lo ve.
 *
 * Minimización (Ley 1581): NO se guarda la respuesta de alergias (dato de
 * salud) ni la autorización de datos, que se da siempre de nuevo antes de
 * enviar. Caduca a las 24 horas y se borra al enviar la solicitud.
 */
export const DRAFT_VERSION = 1;
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const DRAFT_PREFIX = 'af-adoption-draft';

export interface WizardDraft extends ContactDraft {
  questionnaire: QuestionnaireDraft;
  step: number;
  maxStep: number;
}

interface StoredDraft extends WizardDraft {
  v: number;
  savedAt: number;
}

export function draftKey(userId: string, organizationId: string, animalId: string): string {
  return `${DRAFT_PREFIX}:v${DRAFT_VERSION}:${userId}:${organizationId}:${animalId}`;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Valores admitidos de cada selección cerrada (lo demás se descarta). */
const ALLOWED: Partial<Record<QuestionnaireField, readonly string[]>> = {
  documentType: ADOPTER_DOCUMENT_TYPES,
  howHeard: ADOPTION_HOW_HEARD,
  housingType: ADOPTION_HOUSING_TYPES,
  housingTenure: ADOPTION_HOUSING_TENURES,
  landlordAllowsPets: ADOPTION_YES_NO_UNKNOWN,
  hasChildren: ['yes', 'no'],
  householdAgrees: ['yes', 'no'],
  allergies: ADOPTION_ALLERGY_ANSWERS,
  enoughSpace: ['yes', 'no'],
  hoursAlonePerDay: ADOPTION_HOURS_ALONE,
  hasCurrentPets: ['yes', 'no'],
  currentPetsSterilized: ADOPTION_PETS_STERILIZED,
  hadPetsBefore: ['yes', 'no'],
  monthlyBudget: ADOPTION_MONTHLY_BUDGETS,
  canCoverCosts: ['yes', 'no'],
  willSterilize: ['yes', 'no'],
  acceptsFollowUp: ['yes', 'no'],
};

/** Lo que nunca se guarda en el navegador. */
const NEVER_STORED: readonly QuestionnaireField[] = ['allergies', 'dataProcessingAuthorized'];

const MAX_TEXT = 5000;
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '');

/** Reconstruye un cuestionario confiable desde lo guardado: solo claves
 *  conocidas, del tipo esperado y con valores del catálogo. */
export function sanitizeQuestionnaire(raw: unknown): QuestionnaireDraft {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: QuestionnaireDraft = { ...EMPTY_QUESTIONNAIRE, careCommitments: [] };
  for (const field of QUESTIONNAIRE_FIELD_ORDER) {
    if (NEVER_STORED.includes(field)) continue;
    const value = src[field];
    const empty = EMPTY_QUESTIONNAIRE[field];
    if (field === 'careCommitments') {
      if (Array.isArray(value)) {
        out.careCommitments = ADOPTION_CARE_COMMITMENTS.filter((c) => value.includes(c));
      }
    } else if (typeof empty === 'boolean') {
      (out as unknown as Record<string, unknown>)[field] = value === true;
    } else if (ALLOWED[field]) {
      (out as unknown as Record<string, unknown>)[field] =
        typeof value === 'string' && ALLOWED[field]!.includes(value) ? value : '';
    } else {
      (out as unknown as Record<string, unknown>)[field] = str(value);
    }
  }
  return out;
}

export function loadDraft(key: string, now = Date.now()): WizardDraft | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft>;
    if (
      parsed?.v !== DRAFT_VERSION ||
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt > DRAFT_TTL_MS
    ) {
      store.removeItem(key);
      return null;
    }
    const clampStep = (n: unknown) =>
      typeof n === 'number' && Number.isInteger(n)
        ? Math.min(Math.max(n, 0), REVIEW_STEP_INDEX)
        : 0;
    const maxStep = clampStep(parsed.maxStep);
    return {
      fullName: str(parsed.fullName),
      email: str(parsed.email),
      phone: str(parsed.phone),
      message: str(parsed.message),
      questionnaire: sanitizeQuestionnaire(parsed.questionnaire),
      maxStep,
      step: Math.min(clampStep(parsed.step), maxStep),
    };
  } catch {
    return null;
  }
}

export function saveDraft(key: string, draft: WizardDraft, now = Date.now()): boolean {
  const store = storage();
  if (!store) return false;
  const questionnaire: QuestionnaireDraft = {
    ...draft.questionnaire,
    allergies: '',
    dataProcessingAuthorized: false,
  };
  const stored: StoredDraft = { ...draft, questionnaire, v: DRAFT_VERSION, savedAt: now };
  try {
    store.setItem(key, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    /* sin almacenamiento: nada que borrar */
  }
}

/** ¿El borrador tiene algo que valga la pena recuperar? */
export function draftHasAnswers(d: WizardDraft): boolean {
  if (d.message.trim() || d.phone.trim() || d.maxStep > 0) return true;
  return QUESTIONNAIRE_FIELD_ORDER.some((f) => {
    const v = d.questionnaire[f];
    return Array.isArray(v) ? v.length > 0 : typeof v === 'boolean' ? v : v !== '';
  });
}
