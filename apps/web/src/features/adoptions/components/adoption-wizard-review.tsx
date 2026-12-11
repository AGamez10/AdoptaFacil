import {
  ADOPTION_CARE_COMMITMENT_LABELS,
  type AdoptionCareCommitment,
} from '@adoptafacil/contracts';
import type { QuestionnaireDraft } from '../model/adoption-questionnaire-form';
import {
  WIZARD_STEPS,
  type ContactDraft,
  type WizardStepId,
} from '../model/adoption-request-wizard';
import {
  ALLERGY_OPTIONS,
  BUDGET_OPTIONS,
  DOCUMENT_OPTIONS,
  HOURS_ALONE_OPTIONS,
  HOUSING_TENURE_OPTIONS,
  HOUSING_TYPE_OPTIONS,
  HOW_HEARD_OPTIONS,
  STERILIZED_OPTIONS,
  YES_NO,
  YES_NO_UNKNOWN,
  type ChoiceOption,
} from './adoption-wizard-fields';
import { PencilIcon } from './adoption-wizard-icons';
import styles from './adoption-request-wizard.module.scss';

const NOT_ANSWERED = 'Sin responder';
const pick = (options: readonly ChoiceOption[], value: string) =>
  options.find((o) => o.value === value)?.label ?? NOT_ANSWERED;
const txt = (v: string) => v.trim() || NOT_ANSWERED;

type Row = [label: string, value: string];

/** Filas de resumen de cada paso (solo lo que aplica según las respuestas). */
function rowsFor(
  step: Exclude<WizardStepId, 'review'>,
  c: ContactDraft,
  d: QuestionnaireDraft,
  animalName: string,
): Row[] {
  switch (step) {
    case 'about':
      return [
        ['Nombre', txt(c.fullName)],
        ['Correo', txt(c.email)],
        ['Teléfono', c.phone.trim() || 'No indicado'],
        ['Documento', pick(DOCUMENT_OPTIONS, d.documentType)],
        ['Ciudad', txt(d.city)],
        [
          'Cómo nos conociste',
          pick(HOW_HEARD_OPTIONS, d.howHeard) +
            (d.howHeardDetail.trim() ? ` · ${d.howHeardDetail.trim()}` : ''),
        ],
      ];
    case 'reference':
      return [
        ['Referencia', txt(d.referenceName)],
        ['Relación', txt(d.referenceRelationship)],
        ['Teléfono', txt(d.referencePhone)],
        ['Sabe que la pueden contactar', d.referenceInformed ? 'Sí' : 'No'],
      ];
    case 'home': {
      const rows: Row[] = [
        ['Vivienda', pick(HOUSING_TYPE_OPTIONS, d.housingType)],
        ['Es', pick(HOUSING_TENURE_OPTIONS, d.housingTenure)],
      ];
      if (d.housingTenure === 'rented') {
        rows.push(['El arrendador acepta mascotas', pick(YES_NO_UNKNOWN, d.landlordAllowsPets)]);
      }
      rows.push(
        ['Personas en el hogar', txt(d.householdSize)],
        ['Espacio suficiente', pick(YES_NO, d.enoughSpace)],
        [`Dónde dormirá ${animalName}`, txt(d.sleepingPlace)],
      );
      return rows;
    }
    case 'family': {
      const rows: Row[] = [['Niños en casa', pick(YES_NO, d.hasChildren)]];
      if (d.hasChildren === 'yes' && d.childrenAges.trim())
        rows.push(['Edades', d.childrenAges.trim()]);
      rows.push(
        ['Todo el hogar está de acuerdo', pick(YES_NO, d.householdAgrees)],
        ['Tiempo sin compañía', pick(HOURS_ALONE_OPTIONS, d.hoursAlonePerDay)],
        ['Alergias o asma', d.allergies ? pick(ALLERGY_OPTIONS, d.allergies) : 'No respondido'],
      );
      return rows;
    }
    case 'experience': {
      const rows: Row[] = [['Animales actuales', pick(YES_NO, d.hasCurrentPets)]];
      if (d.hasCurrentPets === 'yes') {
        rows.push(
          ['Cuáles', txt(d.currentPets)],
          ['Esterilizados', pick(STERILIZED_OPTIONS, d.currentPetsSterilized)],
        );
      }
      rows.push(['Animales antes', pick(YES_NO, d.hadPetsBefore)]);
      if (d.hadPetsBefore === 'yes') rows.push(['Qué pasó con ellos', txt(d.previousPetsOutcome)]);
      return rows;
    }
    case 'motivation':
      return [
        [`Por qué quieres adoptar a ${animalName}`, txt(c.message)],
        ['Años que vive un perro o gato', txt(d.expectedLifespanYears)],
        ['Dentro de 5 años', txt(d.fiveYearPlan)],
        ['Si su comportamiento no es el esperado', txt(d.behaviorPlan)],
      ];
    case 'care':
      return [
        [
          'Cuidados',
          d.careCommitments.length
            ? d.careCommitments
                .map((v: AdoptionCareCommitment) => ADOPTION_CARE_COMMITMENT_LABELS[v])
                .join(', ')
            : 'Ninguno marcado',
        ],
        ['Gasto mensual estimado', pick(BUDGET_OPTIONS, d.monthlyBudget)],
        ['Cuenta con los recursos', pick(YES_NO, d.canCoverCosts)],
        ['Esterilizaría', pick(YES_NO, d.willSterilize)],
        ['Fotos y videos de seguimiento', pick(YES_NO, d.acceptsFollowUp)],
      ];
  }
}

/** Resumen de todas las respuestas antes de enviar, con "Editar" por paso. */
export function AdoptionWizardReview({
  contact,
  draft,
  animalName,
  onEdit,
}: {
  contact: ContactDraft;
  draft: QuestionnaireDraft;
  animalName: string;
  onEdit: (stepIndex: number) => void;
}) {
  return (
    <div className={styles.review}>
      {WIZARD_STEPS.map((step, index) => {
        if (step.id === 'review') return null;
        const headingId = `adoption-review-${step.id}`;
        return (
          <section key={step.id} className={styles.review__group} aria-labelledby={headingId}>
            <header className={styles.review__head}>
              <h3 id={headingId} className={styles.review__title}>
                {step.label}
              </h3>
              <button type="button" className={styles.review__edit} onClick={() => onEdit(index)}>
                <PencilIcon />
                Editar<span className="sr-only"> {step.label}</span>
              </button>
            </header>
            <dl className={styles.review__list}>
              {rowsFor(step.id, contact, draft, animalName).map(([label, value]) => (
                <div key={label} className={styles.review__row}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}
