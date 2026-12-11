import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_QUESTIONNAIRE, QUESTIONNAIRE_FIELD_ORDER } from './adoption-questionnaire-form';
import {
  DRAFT_TTL_MS,
  REVIEW_STEP_INDEX,
  WIZARD_FIELD_ORDER,
  WIZARD_STEPS,
  clearDraft,
  draftHasAnswers,
  draftKey,
  errorsForStep,
  firstErrorInStep,
  firstInvalidStep,
  loadDraft,
  sanitizeQuestionnaire,
  saveDraft,
  stepIndexOf,
  wizardErrors,
  type WizardDraft,
} from './adoption-request-wizard';

const key = draftKey('user-1', 'org-1', 'animal-1');
const base: WizardDraft = {
  fullName: 'Ana',
  email: 'ana@test.local',
  phone: '',
  message: '',
  questionnaire: { ...EMPTY_QUESTIONNAIRE, city: 'Bogotá' },
  step: 2,
  maxStep: 3,
};

afterEach(() => window.sessionStorage.clear());

describe('wizard steps', () => {
  it('place every questionnaire field in exactly one step (nothing can be left unanswerable)', () => {
    for (const field of QUESTIONNAIRE_FIELD_ORDER) {
      expect(WIZARD_STEPS.filter((s) => s.fields.includes(field))).toHaveLength(1);
    }
    for (const field of ['fullName', 'email', 'phone', 'message'] as const) {
      expect(stepIndexOf(field)).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(WIZARD_FIELD_ORDER).size).toBe(WIZARD_FIELD_ORDER.length);
  });

  it('keeps the Ley 1581 authorization in the final review step', () => {
    expect(stepIndexOf('dataProcessingAuthorized')).toBe(REVIEW_STEP_INDEX);
    expect(WIZARD_STEPS[REVIEW_STEP_INDEX]!.id).toBe('review');
  });

  it('splits errors by step and finds the first pending one', () => {
    const errors = { city: 'x', housingType: 'y', dataProcessingAuthorized: 'z' };
    expect(errorsForStep(0, errors)).toEqual({ city: 'x' });
    expect(firstErrorInStep(2, errors)).toBe('housingType');
    expect(firstInvalidStep(errors)).toBe(0);
    expect(firstInvalidStep({})).toBe(-1);
  });

  it('requires the minimum motivation message like the API', () => {
    const short = wizardErrors({ ...base, message: 'corto' }, {}, {});
    expect(short.message).toMatch(/mínimo 50/);
    const ok = wizardErrors({ ...base, message: 'x'.repeat(50) }, {}, {});
    expect(ok.message).toBeUndefined();
  });
});

describe('draft storage', () => {
  it('round-trips a draft in sessionStorage (not localStorage)', () => {
    expect(saveDraft(key, base)).toBe(true);
    expect(window.localStorage.length).toBe(0);
    expect(loadDraft(key)).toEqual(base);
  });

  it('never stores the health answer nor the data authorization', () => {
    saveDraft(key, {
      ...base,
      questionnaire: { ...base.questionnaire, allergies: 'yes', dataProcessingAuthorized: true },
    });
    const raw = window.sessionStorage.getItem(key)!;
    expect(raw).not.toContain('"allergies":"yes"');
    expect(raw).not.toContain('"dataProcessingAuthorized":true');
    const loaded = loadDraft(key)!;
    expect(loaded.questionnaire.allergies).toBe('');
    expect(loaded.questionnaire.dataProcessingAuthorized).toBe(false);
  });

  it('expires after 24 hours', () => {
    saveDraft(key, base, 1_000);
    expect(loadDraft(key, 1_000 + DRAFT_TTL_MS + 1)).toBeNull();
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });

  it('is scoped to the person and the animal', () => {
    saveDraft(key, base);
    expect(loadDraft(draftKey('user-2', 'org-1', 'animal-1'))).toBeNull();
    expect(loadDraft(draftKey('user-1', 'org-1', 'animal-2'))).toBeNull();
    clearDraft(key);
    expect(loadDraft(key)).toBeNull();
  });

  it('discards tampered or malformed values', () => {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({
        v: 1,
        savedAt: Date.now(),
        fullName: 42,
        step: 99,
        maxStep: -3,
        questionnaire: {
          housingType: 'castle',
          documentType: 'CC',
          careCommitments: ['vet_visits', 'hack'],
          referenceInformed: 'yes',
          city: { evil: true },
          unknownKey: 'x',
        },
      }),
    );
    const d = loadDraft(key)!;
    expect(d.fullName).toBe('');
    expect(d.step).toBe(0);
    expect(d.maxStep).toBe(0);
    expect(d.questionnaire.housingType).toBe('');
    expect(d.questionnaire.documentType).toBe('CC');
    expect(d.questionnaire.careCommitments).toEqual(['vet_visits']);
    expect(d.questionnaire.referenceInformed).toBe(false);
    expect(d.questionnaire.city).toBe('');
    expect('unknownKey' in d.questionnaire).toBe(false);

    window.sessionStorage.setItem(key, '{not json');
    expect(loadDraft(key)).toBeNull();
    expect(sanitizeQuestionnaire(null)).toEqual(EMPTY_QUESTIONNAIRE);
  });

  it('knows when a draft is worth restoring', () => {
    expect(
      draftHasAnswers({ ...base, questionnaire: EMPTY_QUESTIONNAIRE, step: 0, maxStep: 0 }),
    ).toBe(false);
    expect(draftHasAnswers(base)).toBe(true);
  });
});
