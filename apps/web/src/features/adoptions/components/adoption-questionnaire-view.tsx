import type { ReactNode } from 'react';
import {
  ADOPTER_DOCUMENT_TYPE_LABELS,
  ADOPTION_CARE_COMMITMENTS,
  ADOPTION_CARE_COMMITMENT_LABELS,
  ADOPTION_HOURS_ALONE_LABELS,
  ADOPTION_HOUSING_TENURE_LABELS,
  ADOPTION_HOUSING_TYPE_LABELS,
  ADOPTION_HOW_HEARD_LABELS,
  ADOPTION_MONTHLY_BUDGET_LABELS,
  type AdoptionQuestionnaire,
} from '@adoptafacil/contracts';
import { formatBogota } from '../model/adoptions-view';

const yn = (v: boolean) => (v ? 'Sí' : 'No');
const THREE: Record<string, string> = {
  yes: 'Sí',
  no: 'No',
  unknown: 'No lo sabe',
  some: 'Algunos',
  prefer_not: 'Prefirió no responder',
};

/** Respuestas que merecen una mirada antes de aprobar (no deciden solas). */
export function questionnaireAlerts(q: AdoptionQuestionnaire): string[] {
  const alerts: string[] = [];
  if (!q.householdAgrees) alerts.push('No todo el hogar está de acuerdo con adoptar.');
  if (q.housingTenure === 'rented' && q.landlordAllowsPets !== 'yes') {
    alerts.push(
      q.landlordAllowsPets === 'no'
        ? 'El arrendador no acepta mascotas.'
        : 'No sabe si el arrendador acepta mascotas.',
    );
  }
  if (!q.enoughSpace) alerts.push('Dice no tener espacio suficiente.');
  if (q.hoursAlonePerDay === 'gt8') alerts.push('El animal pasaría más de 8 horas solo al día.');
  if (!q.canCoverCosts) alerts.push('Dice no contar con recursos para los gastos.');
  if (!q.willSterilize) alerts.push('No se compromete a esterilizar.');
  if (!q.acceptsFollowUp) alerts.push('No acepta enviar fotos y videos de seguimiento.');
  if (q.hasCurrentPets && q.currentPetsSterilized === 'no') {
    alerts.push('Sus animales actuales no están esterilizados.');
  }
  return alerts;
}

/**
 * Respuestas del cuestionario de la solicitud en modo lectura: para que la
 * organización evalúe desde el tablero, y para que quien postuló vea lo que
 * envió. Las "alertas" solo resaltan respuestas a conversar; la decisión es
 * siempre de la organización.
 */
export function AdoptionQuestionnaireView({
  questionnaire: q,
  showAlerts = true,
}: {
  questionnaire: AdoptionQuestionnaire;
  showAlerts?: boolean;
}) {
  const alerts = showAlerts ? questionnaireAlerts(q) : [];
  return (
    <div className="space-y-4" data-testid="adoption-questionnaire-view">
      {alerts.length > 0 && (
        <div
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
          data-testid="adoption-questionnaire-alerts"
        >
          <p className="text-xs font-semibold uppercase">Para conversar en la entrevista</p>
          <ul className="mt-1 list-disc pl-5">
            {alerts.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      <Group title="Solicitante">
        <Row label="Documento">{capitalize(ADOPTER_DOCUMENT_TYPE_LABELS[q.documentType])}</Row>
        <Row label="Ciudad">{q.city}</Row>
        <Row label="Cómo nos conoció">
          {ADOPTION_HOW_HEARD_LABELS[q.howHeard]}
          {q.howHeardDetail ? ` · ${q.howHeardDetail}` : ''}
        </Row>
        <Row label="Referencia">
          {q.reference.fullName} ({q.reference.relationship}) · {q.reference.phone}
        </Row>
      </Group>

      <Group title="Hogar">
        <Row label="Vivienda">
          {ADOPTION_HOUSING_TYPE_LABELS[q.housingType]} ·{' '}
          {ADOPTION_HOUSING_TENURE_LABELS[q.housingTenure].toLowerCase()}
        </Row>
        {q.landlordAllowsPets && (
          <Row label="Arrendador acepta mascotas">{THREE[q.landlordAllowsPets]}</Row>
        )}
        <Row label="Personas en el hogar">{q.householdSize}</Row>
        <Row label="Niños">
          {yn(q.hasChildren)}
          {q.childrenAges ? ` · ${q.childrenAges}` : ''}
        </Row>
        <Row label="Todos de acuerdo">{yn(q.householdAgrees)}</Row>
        <Row label="Alergias o asma">{q.allergies ? THREE[q.allergies] : 'Sin respuesta'}</Row>
        <Row label="Espacio suficiente">{yn(q.enoughSpace)}</Row>
        <Row label="Dónde dormirá">{q.sleepingPlace}</Row>
        <Row label="Tiempo solo al día">{ADOPTION_HOURS_ALONE_LABELS[q.hoursAlonePerDay]}</Row>
      </Group>

      <Group title="Experiencia">
        <Row label="Animales actuales">
          {q.hasCurrentPets ? q.currentPets : 'No'}
          {q.currentPetsSterilized ? ` · esterilizados: ${THREE[q.currentPetsSterilized]}` : ''}
        </Row>
        <Row label="Animales anteriores">{q.hadPetsBefore ? q.previousPetsOutcome : 'No'}</Row>
      </Group>

      <Group title="Expectativas">
        <Row label="Vida promedio que estima">{q.expectedLifespanYears} años</Row>
        <Row label="En 5 años">{q.fiveYearPlan}</Row>
        <Row label="Si el comportamiento no es el esperado">{q.behaviorPlan}</Row>
      </Group>

      <Group title="Cuidados y recursos">
        <Row label="Cuidados que daría">
          {q.careCommitments.length === 0
            ? 'Ninguno marcado'
            : ADOPTION_CARE_COMMITMENTS.filter((c) => q.careCommitments.includes(c))
                .map((c) => ADOPTION_CARE_COMMITMENT_LABELS[c])
                .join(', ')}
        </Row>
        <Row label="Gasto mensual estimado">{ADOPTION_MONTHLY_BUDGET_LABELS[q.monthlyBudget]}</Row>
        <Row label="Puede cubrir los gastos">{yn(q.canCoverCosts)}</Row>
        <Row label="Esterilizaría">{yn(q.willSterilize)}</Row>
        <Row label="Acepta fotos y videos de seguimiento">{yn(q.acceptsFollowUp)}</Row>
      </Group>

      <p className="text-xs text-muted-foreground">
        Autorizó el tratamiento de sus datos para evaluar esta solicitud el{' '}
        {formatBogota(q.dataAuthorizedAt)} (aviso {q.dataNoticeVersion}).
      </p>
    </div>
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase text-muted-foreground">{title}</h3>
      <dl className="mt-1 space-y-1">{children}</dl>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{children}</dd>
    </div>
  );
}
