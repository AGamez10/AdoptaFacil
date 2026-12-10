import type {
  AdopterDocumentType,
  AdoptionAllergyAnswer,
  AdoptionCareCommitment,
  AdoptionHoursAlone,
  AdoptionHousingTenure,
  AdoptionHousingType,
  AdoptionHowHeard,
  AdoptionMonthlyBudget,
  AdoptionPetsSterilized,
  AdoptionQuestionnaireInput,
  AdoptionYesNoUnknown,
} from '@adoptafacil/contracts';

/** Respuesta sí/no aún sin contestar (`''`). Evita preseleccionar respuestas. */
export type YesNoDraft = '' | 'yes' | 'no';

/**
 * Borrador del cuestionario tal como lo edita el formulario: todo texto o
 * selección vacía (`''`) hasta que la persona responde. Nada viene marcado
 * por defecto, para que cada respuesta sea una decisión de quien postula.
 */
export interface QuestionnaireDraft {
  documentType: '' | AdopterDocumentType;
  city: string;
  howHeard: '' | AdoptionHowHeard;
  howHeardDetail: string;
  referenceName: string;
  referenceRelationship: string;
  referencePhone: string;
  referenceInformed: boolean;
  housingType: '' | AdoptionHousingType;
  housingTenure: '' | AdoptionHousingTenure;
  landlordAllowsPets: '' | AdoptionYesNoUnknown;
  householdSize: string;
  hasChildren: YesNoDraft;
  childrenAges: string;
  householdAgrees: YesNoDraft;
  allergies: '' | AdoptionAllergyAnswer;
  enoughSpace: YesNoDraft;
  sleepingPlace: string;
  hoursAlonePerDay: '' | AdoptionHoursAlone;
  hasCurrentPets: YesNoDraft;
  currentPets: string;
  currentPetsSterilized: '' | AdoptionPetsSterilized;
  hadPetsBefore: YesNoDraft;
  previousPetsOutcome: string;
  expectedLifespanYears: string;
  fiveYearPlan: string;
  behaviorPlan: string;
  careCommitments: AdoptionCareCommitment[];
  monthlyBudget: '' | AdoptionMonthlyBudget;
  canCoverCosts: YesNoDraft;
  willSterilize: YesNoDraft;
  acceptsFollowUp: YesNoDraft;
  dataProcessingAuthorized: boolean;
}

export type QuestionnaireField = keyof QuestionnaireDraft;
export type QuestionnaireErrors = Partial<Record<QuestionnaireField, string>>;

export const EMPTY_QUESTIONNAIRE: QuestionnaireDraft = {
  documentType: '',
  city: '',
  howHeard: '',
  howHeardDetail: '',
  referenceName: '',
  referenceRelationship: '',
  referencePhone: '',
  referenceInformed: false,
  housingType: '',
  housingTenure: '',
  landlordAllowsPets: '',
  householdSize: '',
  hasChildren: '',
  childrenAges: '',
  householdAgrees: '',
  allergies: '',
  enoughSpace: '',
  sleepingPlace: '',
  hoursAlonePerDay: '',
  hasCurrentPets: '',
  currentPets: '',
  currentPetsSterilized: '',
  hadPetsBefore: '',
  previousPetsOutcome: '',
  expectedLifespanYears: '',
  fiveYearPlan: '',
  behaviorPlan: '',
  careCommitments: [],
  monthlyBudget: '',
  canCoverCosts: '',
  willSterilize: '',
  acceptsFollowUp: '',
  dataProcessingAuthorized: false,
};

const PHONE_RE = /^[+\d][\d\s()-]{6,29}$/;
const blank = (v: string) => v.trim().length === 0;
const PICK = 'Elige una opción.';
const ANSWER = 'Responde esta pregunta.';

/** Valida el borrador con las mismas reglas que la API (respuestas
 *  condicionales solo cuando aplican). Vacío = listo para enviar. */
export function validateQuestionnaire(d: QuestionnaireDraft): QuestionnaireErrors {
  const e: QuestionnaireErrors = {};
  const need = (ok: boolean, field: QuestionnaireField, message: string) => {
    if (!ok && !e[field]) e[field] = message;
  };

  need(d.documentType !== '', 'documentType', PICK);
  need(!blank(d.city), 'city', 'Escribe tu ciudad o municipio.');
  need(d.howHeard !== '', 'howHeard', PICK);
  if (d.howHeard === 'other') need(!blank(d.howHeardDetail), 'howHeardDetail', ANSWER);
  need(!blank(d.referenceName), 'referenceName', 'Escribe el nombre de tu referencia.');
  need(
    !blank(d.referenceRelationship),
    'referenceRelationship',
    'Indica el parentesco o relación.',
  );
  need(PHONE_RE.test(d.referencePhone.trim()), 'referencePhone', 'Escribe un teléfono válido.');
  need(
    d.referenceInformed,
    'referenceInformed',
    'Confirma que tu referencia sabe que la pueden contactar.',
  );

  need(d.housingType !== '', 'housingType', PICK);
  need(d.housingTenure !== '', 'housingTenure', PICK);
  if (d.housingTenure === 'rented') need(d.landlordAllowsPets !== '', 'landlordAllowsPets', PICK);
  const size = Number(d.householdSize);
  need(
    Number.isInteger(size) && size >= 1 && size <= 30,
    'householdSize',
    'Escribe cuántas personas viven contigo (incluyéndote).',
  );
  need(d.hasChildren !== '', 'hasChildren', ANSWER);
  need(d.householdAgrees !== '', 'householdAgrees', ANSWER);
  need(d.enoughSpace !== '', 'enoughSpace', ANSWER);
  need(!blank(d.sleepingPlace), 'sleepingPlace', ANSWER);
  need(d.hoursAlonePerDay !== '', 'hoursAlonePerDay', PICK);

  need(d.hasCurrentPets !== '', 'hasCurrentPets', ANSWER);
  if (d.hasCurrentPets === 'yes') {
    need(!blank(d.currentPets), 'currentPets', 'Cuéntanos qué animales tienes.');
    need(d.currentPetsSterilized !== '', 'currentPetsSterilized', PICK);
  }
  need(d.hadPetsBefore !== '', 'hadPetsBefore', ANSWER);
  if (d.hadPetsBefore === 'yes') {
    need(
      !blank(d.previousPetsOutcome),
      'previousPetsOutcome',
      'Cuéntanos qué pasó con tus animales anteriores.',
    );
  }

  const years = Number(d.expectedLifespanYears);
  need(
    !blank(d.expectedLifespanYears) && Number.isInteger(years) && years >= 0 && years <= 40,
    'expectedLifespanYears',
    'Escribe un número de años.',
  );
  need(!blank(d.fiveYearPlan), 'fiveYearPlan', ANSWER);
  need(!blank(d.behaviorPlan), 'behaviorPlan', ANSWER);

  need(d.monthlyBudget !== '', 'monthlyBudget', PICK);
  need(d.canCoverCosts !== '', 'canCoverCosts', ANSWER);
  need(d.willSterilize !== '', 'willSterilize', ANSWER);
  need(d.acceptsFollowUp !== '', 'acceptsFollowUp', ANSWER);
  need(
    d.dataProcessingAuthorized,
    'dataProcessingAuthorized',
    'Para evaluar tu solicitud necesitamos tu autorización.',
  );
  return e;
}

const yes = (v: YesNoDraft) => v === 'yes';
const opt = (v: string) => (blank(v) ? undefined : v.trim());

/** Convierte un borrador VÁLIDO en la entrada de la API. Lo que no aplica
 *  (p. ej. edades de niños cuando no hay niños) no se envía. */
export function toQuestionnaireInput(d: QuestionnaireDraft): AdoptionQuestionnaireInput {
  const hasCurrentPets = yes(d.hasCurrentPets);
  const hadPetsBefore = yes(d.hadPetsBefore);
  const hasChildren = yes(d.hasChildren);
  return {
    documentType: d.documentType as AdopterDocumentType,
    city: d.city.trim(),
    howHeard: d.howHeard as AdoptionHowHeard,
    howHeardDetail: opt(d.howHeardDetail),
    reference: {
      fullName: d.referenceName.trim(),
      relationship: d.referenceRelationship.trim(),
      phone: d.referencePhone.trim(),
    },
    referenceInformed: true,
    housingType: d.housingType as AdoptionHousingType,
    housingTenure: d.housingTenure as AdoptionHousingTenure,
    landlordAllowsPets:
      d.housingTenure === 'rented' ? (d.landlordAllowsPets as AdoptionYesNoUnknown) : undefined,
    householdSize: Number(d.householdSize),
    hasChildren,
    childrenAges: hasChildren ? opt(d.childrenAges) : undefined,
    householdAgrees: yes(d.householdAgrees),
    allergies: d.allergies === '' ? undefined : d.allergies,
    enoughSpace: yes(d.enoughSpace),
    sleepingPlace: d.sleepingPlace.trim(),
    hoursAlonePerDay: d.hoursAlonePerDay as AdoptionHoursAlone,
    hasCurrentPets,
    currentPets: hasCurrentPets ? d.currentPets.trim() : undefined,
    currentPetsSterilized: hasCurrentPets
      ? (d.currentPetsSterilized as AdoptionPetsSterilized)
      : undefined,
    hadPetsBefore,
    previousPetsOutcome: hadPetsBefore ? d.previousPetsOutcome.trim() : undefined,
    expectedLifespanYears: Number(d.expectedLifespanYears),
    fiveYearPlan: d.fiveYearPlan.trim(),
    behaviorPlan: d.behaviorPlan.trim(),
    careCommitments: [...d.careCommitments],
    monthlyBudget: d.monthlyBudget as AdoptionMonthlyBudget,
    canCoverCosts: yes(d.canCoverCosts),
    willSterilize: yes(d.willSterilize),
    acceptsFollowUp: yes(d.acceptsFollowUp),
    dataProcessingAuthorized: true,
  };
}

/** Orden de los campos en pantalla, para llevar el foco al primer error. */
export const QUESTIONNAIRE_FIELD_ORDER: readonly QuestionnaireField[] = [
  'documentType',
  'city',
  'howHeard',
  'howHeardDetail',
  'referenceName',
  'referenceRelationship',
  'referencePhone',
  'referenceInformed',
  'housingType',
  'housingTenure',
  'landlordAllowsPets',
  'householdSize',
  'hasChildren',
  'childrenAges',
  'householdAgrees',
  'allergies',
  'enoughSpace',
  'sleepingPlace',
  'hoursAlonePerDay',
  'hasCurrentPets',
  'currentPets',
  'currentPetsSterilized',
  'hadPetsBefore',
  'previousPetsOutcome',
  'expectedLifespanYears',
  'fiveYearPlan',
  'behaviorPlan',
  'careCommitments',
  'monthlyBudget',
  'canCoverCosts',
  'willSterilize',
  'acceptsFollowUp',
  'dataProcessingAuthorized',
];
