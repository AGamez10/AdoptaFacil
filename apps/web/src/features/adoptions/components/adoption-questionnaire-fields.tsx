import type { ReactNode } from 'react';
import {
  ADOPTER_DOCUMENT_TYPES,
  ADOPTER_DOCUMENT_TYPE_LABELS,
  ADOPTION_CARE_COMMITMENTS,
  ADOPTION_CARE_COMMITMENT_LABELS,
  ADOPTION_DATA_NOTICE_TEXT,
  ADOPTION_HOURS_ALONE,
  ADOPTION_HOURS_ALONE_LABELS,
  ADOPTION_HOUSING_TENURES,
  ADOPTION_HOUSING_TENURE_LABELS,
  ADOPTION_HOUSING_TYPES,
  ADOPTION_HOUSING_TYPE_LABELS,
  ADOPTION_HOW_HEARD,
  ADOPTION_HOW_HEARD_LABELS,
  ADOPTION_MONTHLY_BUDGETS,
  ADOPTION_MONTHLY_BUDGET_LABELS,
  type AdoptionCareCommitment,
} from '@adoptafacil/contracts';
import { Input } from '@adoptafacil/ui';
import type {
  QuestionnaireDraft,
  QuestionnaireErrors,
  QuestionnaireField,
} from '../model/adoption-questionnaire-form';

export interface AdoptionQuestionnaireFieldsProps {
  draft: QuestionnaireDraft;
  errors: QuestionnaireErrors;
  /** Muestra errores solo tras intentar enviar (no al primer tecleo). */
  showErrors: boolean;
  animalName: string;
  onChange: <K extends QuestionnaireField>(field: K, value: QuestionnaireDraft[K]) => void;
}

const fieldId = (field: QuestionnaireField) => `adoption-q-${field}`;
const textareaClass =
  'min-h-20 w-full rounded-md border border-input bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive';
const selectClass =
  'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive';

const yesNo = [
  { value: 'yes', label: 'Sí' },
  { value: 'no', label: 'No' },
] as const;

function labelsOf<T extends string>(values: readonly T[], labels: Record<T, string>) {
  return values.map((value) => ({ value, label: labels[value] }));
}

/**
 * Preguntas del cuestionario estándar de la solicitud de adopción, agrupadas
 * como el formulario de referencia del refugio: solicitante, hogar,
 * experiencia, expectativas, recursos y autorización de datos. Controles
 * nativos (radio, select, casillas) con `fieldset`/`legend` y errores ligados
 * por `aria-describedby`, para que funcione igual con lector de pantalla.
 */
export function AdoptionQuestionnaireFields({
  draft,
  errors,
  showErrors,
  animalName,
  onChange,
}: AdoptionQuestionnaireFieldsProps) {
  const err = (field: QuestionnaireField) => (showErrors ? errors[field] : undefined);

  const errorText = (field: QuestionnaireField) =>
    err(field) ? (
      <p id={`${fieldId(field)}-error`} role="alert" className="text-xs text-destructive">
        {err(field)}
      </p>
    ) : null;

  const text = (
    field: QuestionnaireField,
    label: string,
    opts: {
      hint?: string;
      type?: string;
      autoComplete?: string;
      inputMode?: 'numeric' | 'tel';
    } = {},
  ) => (
    <label className="space-y-1.5 text-sm font-medium" htmlFor={fieldId(field)}>
      {label}
      <Input
        id={fieldId(field)}
        type={opts.type ?? 'text'}
        inputMode={opts.inputMode}
        autoComplete={opts.autoComplete ?? 'off'}
        value={draft[field] as string}
        onChange={(e) => onChange(field, e.target.value as never)}
        aria-invalid={err(field) ? true : undefined}
        aria-describedby={err(field) ? `${fieldId(field)}-error` : undefined}
      />
      {opts.hint && (
        <span className="block text-xs font-normal text-muted-foreground">{opts.hint}</span>
      )}
      {errorText(field)}
    </label>
  );

  const longText = (field: QuestionnaireField, label: string, hint?: string) => (
    <div className="space-y-1.5">
      <label className="text-sm font-medium" htmlFor={fieldId(field)}>
        {label}
      </label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <textarea
        id={fieldId(field)}
        className={textareaClass}
        maxLength={1000}
        value={draft[field] as string}
        onChange={(e) => onChange(field, e.target.value as never)}
        aria-invalid={err(field) ? true : undefined}
        aria-describedby={err(field) ? `${fieldId(field)}-error` : undefined}
      />
      {errorText(field)}
    </div>
  );

  const select = (
    field: QuestionnaireField,
    label: string,
    options: ReadonlyArray<{ value: string; label: string }>,
  ) => (
    <label className="space-y-1.5 text-sm font-medium" htmlFor={fieldId(field)}>
      {label}
      <select
        id={fieldId(field)}
        className={selectClass}
        value={draft[field] as string}
        onChange={(e) => onChange(field, e.target.value as never)}
        aria-invalid={err(field) ? true : undefined}
        aria-describedby={err(field) ? `${fieldId(field)}-error` : undefined}
      >
        <option value="">Elige una opción</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {errorText(field)}
    </label>
  );

  const radios = (
    field: QuestionnaireField,
    legend: string,
    options: ReadonlyArray<{ value: string; label: string }>,
    hint?: string,
  ) => (
    <fieldset
      id={fieldId(field)}
      className="space-y-1.5"
      aria-invalid={err(field) ? true : undefined}
      aria-describedby={err(field) ? `${fieldId(field)}-error` : undefined}
    >
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={fieldId(field)}
              value={o.value}
              checked={draft[field] === o.value}
              onChange={() => onChange(field, o.value as never)}
            />
            {o.label}
          </label>
        ))}
      </div>
      {errorText(field)}
    </fieldset>
  );

  const toggleCare = (value: AdoptionCareCommitment, checked: boolean) => {
    const next = checked
      ? [...draft.careCommitments, value]
      : draft.careCommitments.filter((c) => c !== value);
    onChange('careCommitments', next);
  };

  return (
    <div className="space-y-8">
      <Section
        title="1. Sobre ti"
        description="Tu nombre, correo, teléfono, número de documento y dirección se toman de tu cuenta."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {select(
            'documentType',
            'Tipo de documento',
            labelsOf(ADOPTER_DOCUMENT_TYPES, ADOPTER_DOCUMENT_TYPE_LABELS).map((o) => ({
              ...o,
              label: o.label.charAt(0).toUpperCase() + o.label.slice(1),
            })),
          )}
          {text('city', 'Ciudad o municipio donde vives', { autoComplete: 'address-level2' })}
          {select(
            'howHeard',
            '¿Cómo te enteraste de nosotros?',
            labelsOf(ADOPTION_HOW_HEARD, ADOPTION_HOW_HEARD_LABELS),
          )}
          {draft.howHeard !== '' &&
            text('howHeardDetail', draft.howHeard === 'other' ? '¿Dónde?' : '¿Cuál? (opcional)')}
        </div>
        <fieldset className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium">Referencia personal</legend>
          <p className="text-xs text-muted-foreground">
            Preferiblemente un familiar que no viva contigo. Solo pedimos nombre, relación y
            teléfono; la organización podría llamarla para conocerte mejor.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            {text('referenceName', 'Nombre de tu referencia')}
            {text('referenceRelationship', 'Parentesco o relación')}
            {text('referencePhone', 'Teléfono', { type: 'tel', inputMode: 'tel' })}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              id={fieldId('referenceInformed')}
              type="checkbox"
              className="mt-1"
              checked={draft.referenceInformed}
              onChange={(e) => onChange('referenceInformed', e.target.checked)}
              aria-describedby={
                err('referenceInformed') ? `${fieldId('referenceInformed')}-error` : undefined
              }
            />
            Le conté a esta persona que la incluí como referencia y aceptó que la contacten.
          </label>
          {errorText('referenceInformed')}
        </fieldset>
      </Section>

      <Section title="2. Tu hogar">
        <div className="grid gap-4 sm:grid-cols-2">
          {radios(
            'housingType',
            '¿Dónde vives?',
            labelsOf(ADOPTION_HOUSING_TYPES, ADOPTION_HOUSING_TYPE_LABELS),
          )}
          {radios(
            'housingTenure',
            'La vivienda es…',
            labelsOf(ADOPTION_HOUSING_TENURES, ADOPTION_HOUSING_TENURE_LABELS),
          )}
        </div>
        {draft.housingTenure === 'rented' &&
          radios('landlordAllowsPets', '¿Tu arrendador acepta mascotas en la vivienda?', [
            { value: 'yes', label: 'Sí' },
            { value: 'no', label: 'No' },
            { value: 'unknown', label: 'No lo sé' },
          ])}
        <div className="grid gap-4 sm:grid-cols-2">
          {text('householdSize', '¿Cuántas personas viven en tu casa? (contándote)', {
            type: 'number',
            inputMode: 'numeric',
          })}
          {radios(
            'hoursAlonePerDay',
            `¿Cuánto tiempo al día pasaría ${animalName} solo?`,
            labelsOf(ADOPTION_HOURS_ALONE, ADOPTION_HOURS_ALONE_LABELS),
          )}
        </div>
        {radios('hasChildren', '¿Hay niños en casa?', yesNo)}
        {draft.hasChildren === 'yes' &&
          text('childrenAges', '¿Qué edades tienen? (opcional)', {
            hint: 'Solo las edades, por ejemplo: 3 y 8 años.',
          })}
        {radios(
          'householdAgrees',
          '¿Todas las personas de tu hogar están de acuerdo con adoptar?',
          yesNo,
        )}
        {radios(
          'allergies',
          '¿Alguien en tu hogar tiene alergia a los animales o asma? (opcional)',
          [
            { value: 'yes', label: 'Sí' },
            { value: 'no', label: 'No' },
            { value: 'prefer_not', label: 'Prefiero no responder' },
          ],
          'Es un dato de salud: responder es voluntario y no responder no afecta tu solicitud.',
        )}
        {radios(
          'enoughSpace',
          `¿Tienes espacio suficiente para que ${animalName} esté cómodo?`,
          yesNo,
        )}
        {text('sleepingPlace', `¿Dónde dormirá ${animalName}?`)}
      </Section>

      <Section title="3. Tu experiencia con animales">
        {radios('hasCurrentPets', '¿Tienes otros animales actualmente?', yesNo)}
        {draft.hasCurrentPets === 'yes' && (
          <div className="grid gap-4 sm:grid-cols-2">
            {text('currentPets', '¿Cuáles? (especie y edad)')}
            {radios('currentPetsSterilized', '¿Están esterilizados?', [
              { value: 'yes', label: 'Sí' },
              { value: 'no', label: 'No' },
              { value: 'some', label: 'Algunos' },
            ])}
          </div>
        )}
        {radios('hadPetsBefore', '¿Has tenido otros animales antes?', yesNo)}
        {draft.hadPetsBefore === 'yes' &&
          longText('previousPetsOutcome', '¿Qué animales tuviste y qué pasó con ellos?')}
      </Section>

      <Section title="4. Tus expectativas">
        {text(
          'expectedLifespanYears',
          '¿Cuántos años crees que vive en promedio un perro o un gato?',
          {
            type: 'number',
            inputMode: 'numeric',
          },
        )}
        {longText('fiveYearPlan', `¿Cómo te ves con ${animalName} dentro de 5 años?`)}
        {longText(
          'behaviorPlan',
          `Si el comportamiento de ${animalName} no es el que esperabas (muy juguetón, muerde, inquieto, rebelde), ¿qué harías?`,
        )}
      </Section>

      <Section title="5. Cuidados y recursos">
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">
            ¿Qué cuidados estarían dispuestos a darle tú y tu familia?
          </legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {ADOPTION_CARE_COMMITMENTS.map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.careCommitments.includes(value)}
                  onChange={(e) => toggleCare(value, e.target.checked)}
                />
                {ADOPTION_CARE_COMMITMENT_LABELS[value]}
              </label>
            ))}
          </div>
        </fieldset>
        {radios(
          'monthlyBudget',
          '¿Cuánto crees que gastará al mes?',
          labelsOf(ADOPTION_MONTHLY_BUDGETS, ADOPTION_MONTHLY_BUDGET_LABELS),
        )}
        {radios('canCoverCosts', '¿Cuentas con los recursos para cubrir esos gastos?', yesNo)}
        {radios(
          'willSterilize',
          `¿Esterilizarías a ${animalName} cuando tenga la edad suficiente?`,
          yesNo,
        )}
        {radios(
          'acceptsFollowUp',
          '¿Estarías de acuerdo en enviar fotos y videos durante el seguimiento?',
          yesNo,
          'Los compromisos de cuidado y el plan de seguimiento se pactan después, en el contrato de adopción.',
        )}
      </Section>

      <Section title="6. Tus datos">
        <label className="flex items-start gap-2 text-sm">
          <input
            id={fieldId('dataProcessingAuthorized')}
            type="checkbox"
            className="mt-1"
            checked={draft.dataProcessingAuthorized}
            onChange={(e) => onChange('dataProcessingAuthorized', e.target.checked)}
            aria-describedby={
              err('dataProcessingAuthorized')
                ? `${fieldId('dataProcessingAuthorized')}-error`
                : undefined
            }
          />
          <span>{ADOPTION_DATA_NOTICE_TEXT}</span>
        </label>
        {errorText('dataProcessingAuthorized')}
      </Section>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export { fieldId as adoptionQuestionnaireFieldId };
