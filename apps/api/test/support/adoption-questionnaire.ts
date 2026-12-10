import type { AdoptionQuestionnaireInput } from '@adoptafacil/contracts';

/** Cuestionario estándar de la solicitud de adopción, completo y válido, para
 *  las pruebas que necesitan crear una solicitud. */
export const VALID_ADOPTION_QUESTIONNAIRE: AdoptionQuestionnaireInput = {
  documentType: 'CC',
  city: 'Bogotá',
  howHeard: 'adoptafacil',
  reference: { fullName: 'Referencia de Prueba', relationship: 'Hermana', phone: '3001234567' },
  referenceInformed: true,
  housingType: 'apartment',
  housingTenure: 'rented',
  landlordAllowsPets: 'yes',
  householdSize: 3,
  hasChildren: true,
  childrenAges: '7 años',
  householdAgrees: true,
  allergies: 'no',
  enoughSpace: true,
  sleepingPlace: 'En su cama, en la sala',
  hoursAlonePerDay: '2to4',
  hasCurrentPets: false,
  hadPetsBefore: true,
  previousPetsOutcome: 'Una perrita que vivió con nosotros 14 años.',
  expectedLifespanYears: 14,
  fiveYearPlan: 'En la misma casa, con toda la familia.',
  behaviorPlan: 'Paciencia y asesoría de un etólogo.',
  careCommitments: ['vet_visits', 'vaccines', 'leash_walks'],
  monthlyBudget: '50_70',
  canCoverCosts: true,
  willSterilize: true,
  acceptsFollowUp: true,
  dataProcessingAuthorized: true,
};
