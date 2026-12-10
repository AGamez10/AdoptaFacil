import { adoptionQuestionnaireSchema } from './adoptions.schemas';

const valid = {
  documentType: 'CC',
  city: 'Cali',
  howHeard: 'social_media',
  reference: { fullName: 'Ana', relationship: 'Madre', phone: '+57 300 111 2233' },
  referenceInformed: true,
  housingType: 'house',
  housingTenure: 'owned',
  landlordAllowsPets: 'no',
  householdSize: 2,
  hasChildren: false,
  childrenAges: '4 años',
  householdAgrees: true,
  enoughSpace: true,
  sleepingPlace: 'Habitación',
  hoursAlonePerDay: 'lt2',
  hasCurrentPets: false,
  currentPets: 'gato',
  hadPetsBefore: false,
  expectedLifespanYears: 13,
  fiveYearPlan: 'Juntos.',
  behaviorPlan: 'Paciencia.',
  careCommitments: ['vaccines', 'vaccines', 'grooming'],
  monthlyBudget: 'gt70',
  canCoverCosts: true,
  willSterilize: true,
  acceptsFollowUp: false,
  dataProcessingAuthorized: true,
};

describe('adoptionQuestionnaireSchema', () => {
  it('accepts a complete questionnaire and drops answers that do not apply', () => {
    const out = adoptionQuestionnaireSchema.parse(valid);
    expect(out.landlordAllowsPets).toBeUndefined(); // owned home
    expect(out.childrenAges).toBeUndefined(); // no children
    expect(out.currentPets).toBeUndefined(); // no current pets
    expect(out.careCommitments).toEqual(['vaccines', 'grooming']);
  });

  it('requires the data authorization and the reference consent', () => {
    expect(
      adoptionQuestionnaireSchema.safeParse({ ...valid, dataProcessingAuthorized: false }).success,
    ).toBe(false);
    expect(
      adoptionQuestionnaireSchema.safeParse({ ...valid, referenceInformed: false }).success,
    ).toBe(false);
  });

  it('requires conditional answers only when they apply', () => {
    const rented = { ...valid, housingTenure: 'rented', landlordAllowsPets: undefined };
    expect(adoptionQuestionnaireSchema.safeParse(rented).success).toBe(false);
    const pets = { ...valid, hasCurrentPets: true, currentPets: '' };
    expect(adoptionQuestionnaireSchema.safeParse(pets).success).toBe(false);
    const past = { ...valid, hadPetsBefore: true };
    expect(adoptionQuestionnaireSchema.safeParse(past).success).toBe(false);
  });

  it('rejects unknown keys and server-owned fields', () => {
    expect(adoptionQuestionnaireSchema.safeParse({ ...valid, civilStatus: 'single' }).success).toBe(
      false,
    );
    expect(adoptionQuestionnaireSchema.safeParse({ ...valid, version: 9 }).success).toBe(false);
  });

  it('allergies are optional (sensitive health data)', () => {
    expect(adoptionQuestionnaireSchema.safeParse(valid).success).toBe(true);
    expect(
      adoptionQuestionnaireSchema.safeParse({ ...valid, allergies: 'prefer_not' }).success,
    ).toBe(true);
  });
});
