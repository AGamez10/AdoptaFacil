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
  ADOPTION_MESSAGE_MIN_LENGTH,
  ADOPTION_MONTHLY_BUDGETS,
  ADOPTION_MONTHLY_BUDGET_LABELS,
  type AdoptionCareCommitment,
  type AdoptionHousingType,
} from '@adoptafacil/contracts';
import { Input, cn } from '@adoptafacil/ui';
import type { QuestionnaireDraft, QuestionnaireField } from '../model/adoption-questionnaire-form';
import {
  messageRemaining,
  type ContactDraft,
  type ContactField,
  type WizardErrors,
  type WizardField,
  type WizardStepId,
} from '../model/adoption-request-wizard';
import { BuildingIcon, CheckIcon, DotsIcon, HomeIcon, TreeIcon } from './adoption-wizard-icons';
import styles from './adoption-request-wizard.module.scss';

// --- Identificadores ----------------------------------------------------------

const CONTACT_IDS: Record<ContactField, string> = {
  fullName: 'adoption-full-name',
  email: 'adoption-email',
  phone: 'adoption-phone',
  message: 'adoption-message',
};

/** `id` del control de un campo (o del `fieldset` de una selección). */
export function wizardFieldId(field: WizardField): string {
  return field in CONTACT_IDS ? CONTACT_IDS[field as ContactField] : `adoption-q-${field}`;
}
const errId = (field: WizardField) => `${wizardFieldId(field)}-error`;
const hintId = (field: WizardField) => `${wizardFieldId(field)}-hint`;

// --- Opciones (las mismas de siempre, con las etiquetas del contrato) --------

export interface ChoiceOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

function labelsOf<T extends string>(values: readonly T[], labels: Record<T, string>) {
  return values.map((value) => ({ value, label: labels[value] }));
}
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const YES_NO: readonly ChoiceOption[] = [
  { value: 'yes', label: 'Sí' },
  { value: 'no', label: 'No' },
];
export const YES_NO_UNKNOWN: readonly ChoiceOption[] = [
  ...YES_NO,
  { value: 'unknown', label: 'No lo sé' },
];
export const ALLERGY_OPTIONS: readonly ChoiceOption[] = [
  ...YES_NO,
  { value: 'prefer_not', label: 'Prefiero no responder' },
];
export const STERILIZED_OPTIONS: readonly ChoiceOption[] = [
  ...YES_NO,
  { value: 'some', label: 'Algunos' },
];
export const DOCUMENT_OPTIONS: readonly ChoiceOption[] = labelsOf(
  ADOPTER_DOCUMENT_TYPES,
  ADOPTER_DOCUMENT_TYPE_LABELS,
).map((o) => ({ ...o, label: capitalize(o.label) }));
export const HOW_HEARD_OPTIONS = labelsOf(ADOPTION_HOW_HEARD, ADOPTION_HOW_HEARD_LABELS);
const HOUSING_ICONS: Record<AdoptionHousingType, ReactNode> = {
  house: <HomeIcon />,
  apartment: <BuildingIcon />,
  farm: <TreeIcon />,
  other: <DotsIcon />,
};
export const HOUSING_TYPE_OPTIONS: readonly ChoiceOption[] = ADOPTION_HOUSING_TYPES.map((v) => ({
  value: v,
  label: ADOPTION_HOUSING_TYPE_LABELS[v],
  icon: HOUSING_ICONS[v],
}));
export const HOUSING_TENURE_OPTIONS = labelsOf(
  ADOPTION_HOUSING_TENURES,
  ADOPTION_HOUSING_TENURE_LABELS,
);
export const HOURS_ALONE_OPTIONS = labelsOf(ADOPTION_HOURS_ALONE, ADOPTION_HOURS_ALONE_LABELS);
export const BUDGET_OPTIONS = labelsOf(ADOPTION_MONTHLY_BUDGETS, ADOPTION_MONTHLY_BUDGET_LABELS);

// --- Controles ----------------------------------------------------------------

interface FieldState {
  error?: string;
}

function ErrorText({ field, error }: { field: WizardField; error?: string }) {
  if (!error) return null;
  return (
    <p id={errId(field)} role="alert" className={styles.field__error}>
      {error}
    </p>
  );
}

const describedBy = (...ids: Array<unknown>) =>
  ids.filter((v): v is string => typeof v === 'string' && v.length > 0).join(' ') || undefined;

function TextField({
  field,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  optional,
  type = 'text',
  inputMode,
  autoComplete = 'off',
  maxLength,
  placeholder,
  className,
}: FieldState & {
  field: WizardField;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  hint?: ReactNode;
  optional?: boolean;
  type?: string;
  inputMode?: 'numeric' | 'tel' | 'email' | 'text';
  autoComplete?: string;
  maxLength?: number;
  placeholder?: string;
  className?: string;
}) {
  const id = wizardFieldId(field);
  return (
    <div className={cn(styles.field, className)}>
      <label className={styles.field__label} htmlFor={id}>
        {label}
        {optional && <span className={styles.field__optional}> (opcional)</span>}
      </label>
      {hint && (
        <p id={hintId(field)} className={styles.field__hint}>
          {hint}
        </p>
      )}
      <Input
        id={id}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint && hintId(field), error && errId(field))}
        className={styles.field__input}
      />
      <ErrorText field={field} error={error} />
    </div>
  );
}

function LongText({
  field,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  maxLength = 1000,
  placeholder,
  footer,
}: FieldState & {
  field: WizardField;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  hint?: ReactNode;
  maxLength?: number;
  placeholder?: string;
  footer?: ReactNode;
}) {
  const id = wizardFieldId(field);
  return (
    <div className={styles.field}>
      <label className={styles.field__label} htmlFor={id}>
        {label}
      </label>
      {hint && (
        <p id={hintId(field)} className={styles.field__hint}>
          {hint}
        </p>
      )}
      <textarea
        id={id}
        className={styles.field__textarea}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(
          hint && hintId(field),
          footer ? `${id}-counter` : undefined,
          error && errId(field),
        )}
      />
      {footer}
      <ErrorText field={field} error={error} />
    </div>
  );
}

/**
 * Selección única como tarjetas o chips. Por dentro siguen siendo radios
 * nativos (ocultos a la vista, no al teclado ni al lector de pantalla):
 * flechas para moverse, espacio para elegir, `fieldset`/`legend` para la
 * pregunta y el error ligado por `aria-describedby`.
 */
export function ChoiceGroup({
  field,
  legend,
  options,
  value,
  onChange,
  error,
  hint,
  optional,
  layout = 'pills',
}: FieldState & {
  field: WizardField;
  legend: ReactNode;
  options: readonly ChoiceOption[];
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  optional?: boolean;
  layout?: 'pills' | 'cards' | 'list';
}) {
  const id = wizardFieldId(field);
  return (
    <fieldset
      id={id}
      className={styles.field}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(hint && hintId(field), error && errId(field))}
    >
      <legend className={styles.field__label}>
        {legend}
        {optional && <span className={styles.field__optional}> (opcional)</span>}
      </legend>
      {hint && (
        <p id={hintId(field)} className={styles.field__hint}>
          {hint}
        </p>
      )}
      <div className={styles.choices} data-layout={layout}>
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              className={styles.choice}
              data-checked={checked || undefined}
              data-invalid={error ? true : undefined}
            >
              <input
                type="radio"
                className="sr-only"
                name={id}
                value={o.value}
                checked={checked}
                onChange={() => onChange(o.value)}
              />
              {o.icon && <span className={styles.choice__icon}>{o.icon}</span>}
              <span className={styles.choice__label}>{o.label}</span>
              <span className={styles.choice__check} aria-hidden="true">
                <CheckIcon />
              </span>
            </label>
          );
        })}
      </div>
      <ErrorText field={field} error={error} />
    </fieldset>
  );
}

/** Casilla grande (confirmaciones). Nativa por dentro, como `ChoiceGroup`. */
function CheckCard({
  field,
  checked,
  onChange,
  error,
  children,
  tone = 'default',
}: FieldState & {
  field: WizardField;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  tone?: 'default' | 'legal';
}) {
  const id = wizardFieldId(field);
  return (
    <div className={styles.field}>
      <label
        className={styles.checkcard}
        data-checked={checked || undefined}
        data-invalid={error ? true : undefined}
        data-tone={tone}
      >
        <input
          id={id}
          type="checkbox"
          className="sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId(field) : undefined}
        />
        <span className={styles.checkcard__box} aria-hidden="true">
          <CheckIcon />
        </span>
        <span className={styles.checkcard__text}>{children}</span>
      </label>
      <ErrorText field={field} error={error} />
    </div>
  );
}

// --- Pasos --------------------------------------------------------------------

export interface AdoptionWizardStepFieldsProps {
  stepId: Exclude<WizardStepId, 'review'>;
  animalName: string;
  contact: ContactDraft;
  draft: QuestionnaireDraft;
  /** Errores YA visibles (tras tocar el campo o intentar continuar). */
  errors: WizardErrors;
  onContactChange: (field: ContactField, value: string) => void;
  onChange: <K extends QuestionnaireField>(field: K, value: QuestionnaireDraft[K]) => void;
  onBlurField: (field: WizardField) => void;
}

/**
 * Las preguntas de UN paso del asistente. Mismas preguntas, mismas opciones y
 * mismas condiciones que el formulario estándar (PR 182); cambia solo cómo
 * se presentan: tarjetas y chips en lugar de radios sueltos, ayudas cortas y
 * límites de longitud iguales a los de la API.
 */
export function AdoptionWizardStepFields({
  stepId,
  animalName,
  contact,
  draft,
  errors,
  onContactChange,
  onChange,
  onBlurField,
}: AdoptionWizardStepFieldsProps) {
  const text = (field: QuestionnaireField) => ({
    field,
    value: draft[field] as string,
    onChange: (v: string) => onChange(field, v as never),
    onBlur: () => onBlurField(field),
    error: errors[field],
  });
  const choice = (field: QuestionnaireField) => ({
    field,
    value: draft[field] as string,
    onChange: (v: string) => {
      onChange(field, v as never);
      onBlurField(field);
    },
    error: errors[field],
  });

  switch (stepId) {
    case 'about':
      return (
        <div className={styles.stack}>
          <div className={styles.grid2}>
            <TextField
              field="fullName"
              label="Nombre completo"
              autoComplete="name"
              maxLength={200}
              value={contact.fullName}
              onChange={(v) => onContactChange('fullName', v)}
              onBlur={() => onBlurField('fullName')}
              error={errors.fullName}
            />
            <TextField
              field="email"
              label="Correo"
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={320}
              value={contact.email}
              onChange={(v) => onContactChange('email', v)}
              onBlur={() => onBlurField('email')}
              error={errors.email}
            />
            <TextField
              field="phone"
              label="Teléfono"
              optional
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={30}
              value={contact.phone}
              onChange={(v) => onContactChange('phone', v)}
              onBlur={() => onBlurField('phone')}
            />
            <TextField
              {...text('city')}
              label="Ciudad o municipio donde vives"
              autoComplete="address-level2"
              maxLength={120}
              placeholder="Por ejemplo: Medellín"
            />
          </div>
          <ChoiceGroup
            {...choice('documentType')}
            legend="Tipo de documento"
            options={DOCUMENT_OPTIONS}
          />
          <ChoiceGroup
            {...choice('howHeard')}
            legend="¿Cómo te enteraste de nosotros?"
            options={HOW_HEARD_OPTIONS}
          />
          {draft.howHeard !== '' && (
            <TextField
              {...text('howHeardDetail')}
              label={draft.howHeard === 'other' ? '¿Dónde?' : '¿Cuál?'}
              optional={draft.howHeard !== 'other'}
              maxLength={200}
            />
          )}
        </div>
      );

    case 'reference':
      return (
        <div className={styles.stack}>
          <div className={styles.grid2}>
            <TextField
              {...text('referenceName')}
              label="Nombre de tu referencia"
              autoComplete="off"
              maxLength={200}
            />
            <TextField
              {...text('referenceRelationship')}
              label="Parentesco o relación"
              maxLength={80}
              placeholder="Por ejemplo: hermana, tío, amiga"
            />
            <TextField
              {...text('referencePhone')}
              label="Teléfono"
              type="tel"
              inputMode="tel"
              maxLength={30}
              placeholder="300 123 4567"
            />
          </div>
          <CheckCard
            field="referenceInformed"
            checked={draft.referenceInformed}
            onChange={(v) => onChange('referenceInformed', v)}
            error={errors.referenceInformed}
          >
            Le conté a esta persona que la incluí como referencia y aceptó que la contacten.
          </CheckCard>
        </div>
      );

    case 'home':
      return (
        <div className={styles.stack}>
          <ChoiceGroup
            {...choice('housingType')}
            legend="¿Dónde vives?"
            options={HOUSING_TYPE_OPTIONS}
            layout="cards"
          />
          <ChoiceGroup
            {...choice('housingTenure')}
            legend="La vivienda es…"
            options={HOUSING_TENURE_OPTIONS}
          />
          {draft.housingTenure === 'rented' && (
            <ChoiceGroup
              {...choice('landlordAllowsPets')}
              legend="¿Tu arrendador acepta mascotas en la vivienda?"
              options={YES_NO_UNKNOWN}
            />
          )}
          <TextField
            {...text('householdSize')}
            label="¿Cuántas personas viven en tu casa? (contándote)"
            type="number"
            inputMode="numeric"
            className={styles.field_narrow}
          />
          <ChoiceGroup
            {...choice('enoughSpace')}
            legend={`¿Tienes espacio suficiente para que ${animalName} viva con comodidad?`}
            options={YES_NO}
          />
          <TextField
            {...text('sleepingPlace')}
            label={`¿Dónde dormirá ${animalName}?`}
            maxLength={300}
            placeholder="Por ejemplo: en su cama, en la sala"
          />
        </div>
      );

    case 'family':
      return (
        <div className={styles.stack}>
          <ChoiceGroup {...choice('hasChildren')} legend="¿Hay niños en casa?" options={YES_NO} />
          {draft.hasChildren === 'yes' && (
            <TextField
              {...text('childrenAges')}
              label="¿Qué edades tienen?"
              optional
              hint="Solo las edades, por ejemplo: 3 y 8 años."
              maxLength={100}
            />
          )}
          <ChoiceGroup
            {...choice('householdAgrees')}
            legend="¿Todas las personas de tu hogar están de acuerdo con adoptar?"
            options={YES_NO}
          />
          <ChoiceGroup
            {...choice('hoursAlonePerDay')}
            legend={`¿Cuánto tiempo al día pasaría ${animalName} sin compañía?`}
            options={HOURS_ALONE_OPTIONS}
            layout="list"
          />
          <ChoiceGroup
            {...choice('allergies')}
            legend="¿Alguien en tu hogar tiene alergia a los animales o asma?"
            optional
            hint="Es un dato de salud: responder es voluntario y no responder no afecta tu solicitud."
            options={ALLERGY_OPTIONS}
          />
        </div>
      );

    case 'experience':
      return (
        <div className={styles.stack}>
          <ChoiceGroup
            {...choice('hasCurrentPets')}
            legend="¿Tienes otros animales actualmente?"
            options={YES_NO}
          />
          {draft.hasCurrentPets === 'yes' && (
            <div className={styles.nested}>
              <TextField
                {...text('currentPets')}
                label="¿Cuáles? (especie y edad)"
                maxLength={500}
                placeholder="Por ejemplo: una gata de 4 años"
              />
              <ChoiceGroup
                {...choice('currentPetsSterilized')}
                legend="¿Están esterilizados?"
                options={STERILIZED_OPTIONS}
              />
            </div>
          )}
          <ChoiceGroup
            {...choice('hadPetsBefore')}
            legend="¿Has tenido otros animales antes?"
            options={YES_NO}
          />
          {draft.hadPetsBefore === 'yes' && (
            <div className={styles.nested}>
              <LongText
                {...text('previousPetsOutcome')}
                label="¿Qué animales tuviste y qué pasó con ellos?"
              />
            </div>
          )}
        </div>
      );

    case 'motivation': {
      const remaining = messageRemaining(contact.message);
      const typed = Math.min(contact.message.trim().length, ADOPTION_MESSAGE_MIN_LENGTH);
      return (
        <div className={styles.stack}>
          <LongText
            field="message"
            label={`¿Por qué quieres adoptar a ${animalName}?`}
            hint="Cuéntalo con tus palabras: qué te hizo elegirle y cómo imaginas su vida contigo."
            maxLength={5000}
            value={contact.message}
            onChange={(v) => onContactChange('message', v)}
            onBlur={() => onBlurField('message')}
            error={errors.message}
            footer={
              <div className={styles.counter}>
                <span
                  className={styles.counter__bar}
                  aria-hidden="true"
                  data-done={remaining === 0 || undefined}
                >
                  <span style={{ width: `${(typed / ADOPTION_MESSAGE_MIN_LENGTH) * 100}%` }} />
                </span>
                <p
                  id="adoption-message-counter"
                  className={styles.counter__text}
                  aria-live="polite"
                >
                  {remaining > 0
                    ? `Faltan ${remaining} caracteres (mínimo ${ADOPTION_MESSAGE_MIN_LENGTH}).`
                    : 'Mensaje listo.'}
                </p>
              </div>
            }
          />
          <TextField
            {...text('expectedLifespanYears')}
            label="¿Cuántos años crees que vive en promedio un perro o un gato?"
            type="number"
            inputMode="numeric"
            className={styles.field_narrow}
          />
          <LongText
            {...text('fiveYearPlan')}
            label={`¿Cómo te ves con ${animalName} dentro de 5 años?`}
          />
          <LongText
            {...text('behaviorPlan')}
            label={`Si el comportamiento de ${animalName} no es el que esperabas (muy juguetón, muerde, inquieto, rebelde), ¿qué harías?`}
          />
        </div>
      );
    }

    case 'care': {
      const toggleCare = (value: AdoptionCareCommitment) => {
        const next = draft.careCommitments.includes(value)
          ? draft.careCommitments.filter((c) => c !== value)
          : [...draft.careCommitments, value];
        onChange('careCommitments', next);
      };
      return (
        <div className={styles.stack}>
          <fieldset id={wizardFieldId('careCommitments')} className={styles.field}>
            <legend className={styles.field__label}>
              ¿Qué cuidados estarían dispuestos a darle tú y tu familia?
            </legend>
            <p className={styles.field__hint}>Marca todos los que apliquen.</p>
            <div className={styles.choices} data-layout="chips">
              {ADOPTION_CARE_COMMITMENTS.map((value) => {
                const checked = draft.careCommitments.includes(value);
                return (
                  <label key={value} className={styles.choice} data-checked={checked || undefined}>
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={() => toggleCare(value)}
                    />
                    <span className={styles.choice__tick} aria-hidden="true">
                      <CheckIcon />
                    </span>
                    <span className={styles.choice__label}>
                      {ADOPTION_CARE_COMMITMENT_LABELS[value]}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <ChoiceGroup
            {...choice('monthlyBudget')}
            legend="¿Cuánto crees que gastará al mes?"
            options={BUDGET_OPTIONS}
          />
          <ChoiceGroup
            {...choice('canCoverCosts')}
            legend="¿Cuentas con los recursos para cubrir esos gastos?"
            options={YES_NO}
          />
          <ChoiceGroup
            {...choice('willSterilize')}
            legend={`¿Esterilizarías a ${animalName} cuando tenga la edad suficiente?`}
            options={YES_NO}
          />
          <ChoiceGroup
            {...choice('acceptsFollowUp')}
            legend="¿Estarías de acuerdo en enviar fotos y videos durante el seguimiento?"
            hint="Los compromisos de cuidado y el plan de seguimiento se pactan después, en el contrato de adopción."
            options={YES_NO}
          />
        </div>
      );
    }
  }
}

/** Autorización de datos (Ley 1581): el texto exacto del contrato, sin marcar
 *  por defecto y nunca recuperada de un borrador. */
export function AdoptionConsentField({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  error?: string;
}) {
  return (
    <CheckCard
      field="dataProcessingAuthorized"
      checked={checked}
      onChange={onChange}
      error={error}
      tone="legal"
    >
      {ADOPTION_DATA_NOTICE_TEXT}
    </CheckCard>
  );
}
