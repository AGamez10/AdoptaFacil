import { describe, expect, it } from 'vitest';
import {
  EMPTY_QUESTIONNAIRE,
  toQuestionnaireInput,
  validateQuestionnaire,
  type QuestionnaireDraft,
} from './adoption-questionnaire-form';

const complete: QuestionnaireDraft = {
  ...EMPTY_QUESTIONNAIRE,
  documentType: 'CC',
  city: 'Bogotá',
  howHeard: 'social_media',
  referenceName: 'Ana Pérez',
  referenceRelationship: 'Hermana',
  referencePhone: '300 123 4567',
  referenceInformed: true,
  housingType: 'apartment',
  housingTenure: 'owned',
  householdSize: '3',
  hasChildren: 'no',
  childrenAges: '5 años',
  householdAgrees: 'yes',
  enoughSpace: 'yes',
  sleepingPlace: 'En su cama, en la sala',
  hoursAlonePerDay: '2to4',
  hasCurrentPets: 'no',
  currentPets: 'un gato',
  hadPetsBefore: 'yes',
  previousPetsOutcome: 'Una perrita que murió de vieja a los 15 años.',
  expectedLifespanYears: '14',
  fiveYearPlan: 'Juntos, en la misma casa.',
  behaviorPlan: 'Buscar un etólogo y tener paciencia.',
  careCommitments: ['vet_visits', 'vaccines'],
  monthlyBudget: '50_70',
  canCoverCosts: 'yes',
  willSterilize: 'yes',
  acceptsFollowUp: 'yes',
  dataProcessingAuthorized: true,
};

describe('adoption questionnaire form', () => {
  it('a blank form lists every required answer and the data authorization', () => {
    const errors = validateQuestionnaire(EMPTY_QUESTIONNAIRE);
    expect(errors.city).toBeDefined();
    expect(errors.referencePhone).toBeDefined();
    expect(errors.dataProcessingAuthorized).toBeDefined();
    // Optional / not-applicable questions are never required.
    expect(errors.allergies).toBeUndefined();
    expect(errors.childrenAges).toBeUndefined();
    expect(errors.landlordAllowsPets).toBeUndefined();
    expect(errors.currentPets).toBeUndefined();
  });

  it('a complete form has no errors', () => {
    expect(validateQuestionnaire(complete)).toEqual({});
  });

  it('asks the conditional questions only when they apply', () => {
    const rented = validateQuestionnaire({ ...complete, housingTenure: 'rented' });
    expect(rented.landlordAllowsPets).toBeDefined();
    const pets = validateQuestionnaire({ ...complete, hasCurrentPets: 'yes', currentPets: '' });
    expect(pets.currentPets).toBeDefined();
    expect(pets.currentPetsSterilized).toBeDefined();
    const other = validateQuestionnaire({ ...complete, howHeard: 'other' });
    expect(other.howHeardDetail).toBeDefined();
  });

  it('does not send answers that do not apply (data minimization)', () => {
    const input = toQuestionnaireInput(complete);
    expect(input.childrenAges).toBeUndefined(); // no children
    expect(input.currentPets).toBeUndefined(); // no current pets
    expect(input.landlordAllowsPets).toBeUndefined(); // owned home
    expect(input.allergies).toBeUndefined(); // not answered
    expect(input.householdSize).toBe(3);
    expect(input.expectedLifespanYears).toBe(14);
    expect(input.dataProcessingAuthorized).toBe(true);
    expect(input).not.toHaveProperty('dataAuthorizedAt');
  });

  it('rejects an invalid reference phone and household size', () => {
    const errors = validateQuestionnaire({
      ...complete,
      referencePhone: 'abc',
      householdSize: '0',
    });
    expect(errors.referencePhone).toBeDefined();
    expect(errors.householdSize).toBeDefined();
  });
});
