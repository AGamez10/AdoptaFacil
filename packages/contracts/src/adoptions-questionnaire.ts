// Module: M04 adoptions · Contracts owner: @fabian
//
// Cuestionario ESTÁNDAR de la solicitud de adopción (RF10). Toma como base el
// "Formulario de Adopción responsable" de un refugio aliado (2022) y deja en la
// SOLICITUD solo lo que sirve para EVALUAR al posible adoptante. Lo que es
// compromiso u obligación (cláusulas, recomendaciones, aviso legal, firmas y los
// datos del animal entregado) vive en el CONTRATO, que se genera después de
// aprobar la solicitud y toma de aquí lo que necesita (p. ej. el tipo de
// documento), sin volver a pedirlo.
//
// Ley 1581 de 2012 (minimización y finalidad):
//   - No se pide foto del documento ni copia de la cédula de la referencia: la
//     organización verifica la identidad con el documento original en la
//     entrevista y lo deja constar en el contrato (`identityDocumentVerified`).
//   - No se pide estado civil: lo pertinente para evaluar (quién vive en el
//     hogar y si todos están de acuerdo) ya se pregunta directamente.
//   - La pregunta de alergias/asma toca datos de salud (dato sensible, art. 5):
//     es FACULTATIVA y admite "Prefiero no responder" (art. 6).
//   - De los niños solo se piden edades, nunca nombres.
//   - La referencia personal es un tercero: el solicitante declara que le
//     informó y que la persona aceptó ser contactada.
//   - La autorización de tratamiento queda registrada con su versión de texto y
//     la hora UTC en que la API la recibió.
//
// SÓLO TIPOS y catálogos inmutables (la validación en runtime vive en la api).
import type { AdopterDocumentType } from './adoptions';

/** Versión del cuestionario. Sube cuando cambian las preguntas, para que la
 *  organización sepa con qué formulario se respondió cada solicitud. */
export const ADOPTION_QUESTIONNAIRE_VERSION = 1;

/** Versión del aviso de tratamiento de datos que acepta el solicitante. */
export const ADOPTION_DATA_NOTICE_VERSION = 'solicitud-adopcion-v1';

/** Texto del aviso que se muestra junto a la casilla de autorización. */
export const ADOPTION_DATA_NOTICE_TEXT =
  'Autorizo a la organización que publica este animal a tratar los datos de esta solicitud ' +
  'con la única finalidad de evaluarla, contactarme y, si es aprobada, preparar el contrato ' +
  'de adopción y su seguimiento (Ley 1581 de 2012). AdoptaFácil los guarda por encargo de la ' +
  'organización. Puedo conocer, actualizar, rectificar o pedir la supresión de mis datos ' +
  'desde mi cuenta o por los canales de la política de tratamiento de datos.';

// --- Catálogos --------------------------------------------------------------

export type AdoptionHowHeard =
  'social_media' | 'adoptafacil' | 'friend_family' | 'event' | 'veterinary' | 'other';
export const ADOPTION_HOW_HEARD: readonly AdoptionHowHeard[] = [
  'social_media',
  'adoptafacil',
  'friend_family',
  'event',
  'veterinary',
  'other',
];
export const ADOPTION_HOW_HEARD_LABELS: Record<AdoptionHowHeard, string> = {
  social_media: 'Redes sociales',
  adoptafacil: 'AdoptaFácil',
  friend_family: 'Un amigo o familiar',
  event: 'Una jornada o evento de adopción',
  veterinary: 'Una veterinaria',
  other: 'Otro',
};

export type AdoptionHousingType = 'house' | 'apartment' | 'farm' | 'other';
export const ADOPTION_HOUSING_TYPES: readonly AdoptionHousingType[] = [
  'house',
  'apartment',
  'farm',
  'other',
];
export const ADOPTION_HOUSING_TYPE_LABELS: Record<AdoptionHousingType, string> = {
  house: 'Casa',
  apartment: 'Apartamento',
  farm: 'Finca',
  other: 'Otro',
};

export type AdoptionHousingTenure = 'owned' | 'rented' | 'family';
export const ADOPTION_HOUSING_TENURES: readonly AdoptionHousingTenure[] = [
  'owned',
  'rented',
  'family',
];
export const ADOPTION_HOUSING_TENURE_LABELS: Record<AdoptionHousingTenure, string> = {
  owned: 'Propia',
  rented: 'En arriendo',
  family: 'Familiar',
};

/** Respuesta de tres vías para preguntas que el solicitante puede no saber. */
export type AdoptionYesNoUnknown = 'yes' | 'no' | 'unknown';
export const ADOPTION_YES_NO_UNKNOWN: readonly AdoptionYesNoUnknown[] = ['yes', 'no', 'unknown'];

/** Alergias/asma (dato de salud): siempre facultativa. */
export type AdoptionAllergyAnswer = 'yes' | 'no' | 'prefer_not';
export const ADOPTION_ALLERGY_ANSWERS: readonly AdoptionAllergyAnswer[] = [
  'yes',
  'no',
  'prefer_not',
];

export type AdoptionPetsSterilized = 'yes' | 'no' | 'some';
export const ADOPTION_PETS_STERILIZED: readonly AdoptionPetsSterilized[] = ['yes', 'no', 'some'];

export type AdoptionHoursAlone = 'lt2' | '2to4' | '4to8' | 'gt8';
export const ADOPTION_HOURS_ALONE: readonly AdoptionHoursAlone[] = ['lt2', '2to4', '4to8', 'gt8'];
export const ADOPTION_HOURS_ALONE_LABELS: Record<AdoptionHoursAlone, string> = {
  lt2: 'Menos de 2 horas',
  '2to4': 'De 2 a 4 horas',
  '4to8': 'De 4 a 8 horas',
  gt8: 'Más de 8 horas',
};

/** Rangos de gasto mensual estimado (pesos colombianos). */
export type AdoptionMonthlyBudget = '20_30' | '30_40' | '40_50' | '50_70' | 'gt70';
export const ADOPTION_MONTHLY_BUDGETS: readonly AdoptionMonthlyBudget[] = [
  '20_30',
  '30_40',
  '40_50',
  '50_70',
  'gt70',
];
export const ADOPTION_MONTHLY_BUDGET_LABELS: Record<AdoptionMonthlyBudget, string> = {
  '20_30': '$20.000 a $30.000',
  '30_40': '$30.000 a $40.000',
  '40_50': '$40.000 a $50.000',
  '50_70': '$50.000 a $70.000',
  gt70: 'Más de $70.000',
};

/** Cuidados que el hogar está dispuesto a dar (selección múltiple). */
export type AdoptionCareCommitment =
  | 'vet_visits'
  | 'vaccines'
  | 'deworming'
  | 'leash_walks'
  | 'id_tag'
  | 'clean_water'
  | 'quality_food'
  | 'grooming'
  | 'litter_box';
export const ADOPTION_CARE_COMMITMENTS: readonly AdoptionCareCommitment[] = [
  'vet_visits',
  'vaccines',
  'deworming',
  'leash_walks',
  'id_tag',
  'clean_water',
  'quality_food',
  'grooming',
  'litter_box',
];
export const ADOPTION_CARE_COMMITMENT_LABELS: Record<AdoptionCareCommitment, string> = {
  vet_visits: 'Visitas periódicas al veterinario',
  vaccines: 'Vacunación y vitaminas al día',
  deworming: 'Desparasitación cada 3 meses',
  leash_walks: 'Paseos con correa',
  id_tag: 'Collar con placa de identificación',
  clean_water: 'Agua limpia todos los días',
  quality_food: 'Alimento concentrado de calidad',
  grooming: 'Cepillado del pelo',
  litter_box: 'Limpieza diaria del arenero (gatos)',
};

// --- Cuestionario -------------------------------------------------------------

/** Referencia personal (preferiblemente un familiar). Dato de un TERCERO. */
export interface AdoptionPersonalReference {
  fullName: string;
  /** Parentesco o relación ("hermana", "compañero de trabajo"). */
  relationship: string;
  phone: string;
}

/**
 * Respuestas de la solicitud de adopción. Nombre, correo, teléfono, número de
 * documento y dirección vienen de la cuenta y del perfil (no se repiten aquí);
 * la motivación ("¿Por qué deseas adoptar?") es `AdoptionRequest.message`.
 */
export interface AdoptionQuestionnaire {
  /** {@link ADOPTION_QUESTIONNAIRE_VERSION} con que se respondió. */
  version: number;

  // 1. Solicitante
  documentType: AdopterDocumentType;
  /** Ciudad o municipio donde vive. */
  city: string;
  howHeard: AdoptionHowHeard;
  /** Detalle libre cuando `howHeard` es `other` (o cuál red/evento). */
  howHeardDetail?: string;
  reference: AdoptionPersonalReference;
  /** El solicitante informó a su referencia y esta aceptó ser contactada. */
  referenceInformed: true;

  // 2. Hogar y convivencia
  housingType: AdoptionHousingType;
  housingTenure: AdoptionHousingTenure;
  /** Solo si `housingTenure` es `rented`: ¿el arrendador acepta mascotas? */
  landlordAllowsPets?: AdoptionYesNoUnknown;
  /** Personas que viven en el hogar, incluido el solicitante. */
  householdSize: number;
  hasChildren: boolean;
  /** Edades de los niños (texto corto, sin nombres), si `hasChildren`. */
  childrenAges?: string;
  /** Todas las personas del hogar están de acuerdo con adoptar. */
  householdAgrees: boolean;
  /** Facultativa (dato de salud). Ausente = no respondió. */
  allergies?: AdoptionAllergyAnswer;
  enoughSpace: boolean;
  /** Dónde dormirá el animal. */
  sleepingPlace: string;
  hoursAlonePerDay: AdoptionHoursAlone;

  // 3. Experiencia con animales
  hasCurrentPets: boolean;
  /** Qué animales tiene hoy (especie, edad), si `hasCurrentPets`. */
  currentPets?: string;
  currentPetsSterilized?: AdoptionPetsSterilized;
  hadPetsBefore: boolean;
  /** Qué animales tuvo y qué pasó con ellos, si `hadPetsBefore`. */
  previousPetsOutcome?: string;

  // 4. Expectativas
  /** Cuántos años cree que vive en promedio un perro o un gato. */
  expectedLifespanYears: number;
  /** Cómo se ve con el animal dentro de 5 años. */
  fiveYearPlan: string;
  /** Qué haría si el comportamiento del animal no es el que espera. */
  behaviorPlan: string;

  // 5. Recursos y cuidados
  careCommitments: AdoptionCareCommitment[];
  monthlyBudget: AdoptionMonthlyBudget;
  canCoverCosts: boolean;
  /** Se compromete a esterilizar al animal cuando tenga la edad. */
  willSterilize: boolean;
  /** Acepta enviar fotos y videos durante el seguimiento. */
  acceptsFollowUp: boolean;

  // 6. Autorización de datos (Ley 1581)
  dataProcessingAuthorized: true;
  /** {@link ADOPTION_DATA_NOTICE_VERSION} del texto aceptado (lo fija la API). */
  dataNoticeVersion: string;
  /** ISO-8601 UTC en que la API recibió la autorización (lo fija la API). */
  dataAuthorizedAt: string;
}

/** Lo que manda el cliente: la versión y la hora de la autorización las fija
 *  el servidor, nunca el navegador. */
export type AdoptionQuestionnaireInput = Omit<
  AdoptionQuestionnaire,
  'version' | 'dataNoticeVersion' | 'dataAuthorizedAt'
>;
