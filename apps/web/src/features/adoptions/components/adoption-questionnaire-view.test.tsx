import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AdoptionQuestionnaire } from '@adoptafacil/contracts';
import { AdoptionQuestionnaireView, questionnaireAlerts } from './adoption-questionnaire-view';

const q: AdoptionQuestionnaire = {
  version: 1,
  documentType: 'CC',
  city: 'Medellín',
  howHeard: 'friend_family',
  reference: { fullName: 'Luis Gómez', relationship: 'Tío', phone: '3001112233' },
  referenceInformed: true,
  housingType: 'house',
  housingTenure: 'rented',
  landlordAllowsPets: 'unknown',
  householdSize: 4,
  hasChildren: true,
  childrenAges: '6 y 10 años',
  householdAgrees: true,
  enoughSpace: true,
  sleepingPlace: 'Patio cubierto',
  hoursAlonePerDay: 'gt8',
  hasCurrentPets: false,
  hadPetsBefore: false,
  expectedLifespanYears: 12,
  fiveYearPlan: 'Con la familia completa.',
  behaviorPlan: 'Entrenamiento con refuerzo positivo.',
  careCommitments: ['leash_walks', 'vet_visits'],
  monthlyBudget: 'gt70',
  canCoverCosts: true,
  willSterilize: true,
  acceptsFollowUp: true,
  dataProcessingAuthorized: true,
  dataNoticeVersion: 'solicitud-adopcion-v1',
  dataAuthorizedAt: '2026-12-07T20:00:00.000Z',
};

describe('AdoptionQuestionnaireView', () => {
  it('highlights the answers worth discussing, without scoring the applicant', () => {
    expect(questionnaireAlerts(q)).toEqual([
      'No sabe si el arrendador acepta mascotas.',
      'El animal pasaría más de 8 horas solo al día.',
    ]);
  });

  it('shows the answers by section, care commitments in catalog order', () => {
    render(<AdoptionQuestionnaireView questionnaire={q} />);
    expect(screen.getByText('Medellín')).toBeInTheDocument();
    expect(screen.getByText(/Luis Gómez \(Tío\)/)).toBeInTheDocument();
    expect(
      screen.getByText('Visitas periódicas al veterinario, Paseos con correa'),
    ).toBeInTheDocument();
    expect(screen.getByText('Sin respuesta')).toBeInTheDocument(); // allergies not answered
    expect(screen.getByTestId('adoption-questionnaire-alerts')).toBeInTheDocument();
  });

  it('the applicant sees their answers without the evaluation alerts', () => {
    render(<AdoptionQuestionnaireView questionnaire={q} showAlerts={false} />);
    expect(screen.queryByTestId('adoption-questionnaire-alerts')).toBeNull();
  });
});
