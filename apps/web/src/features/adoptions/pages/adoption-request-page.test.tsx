import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@adoptafacil/contracts';
import { renderShell } from '../../../test-utils';
import {
  EMPTY_QUESTIONNAIRE,
  toQuestionnaireInput,
  type QuestionnaireDraft,
} from '../model/adoption-questionnaire-form';

/**
 * T-028a — the person adoption-request form at `/adopciones/solicitar`, now a
 * step-by-step wizard. Same fields, same validation and the SAME `POST
 * /adoptions` body as the standard form (PR 182): the happy path below checks
 * the exact payload. Without a chosen animal it shows the (typed) integration
 * point with the M03 public catalog.
 */
function personSession() {
  return {
    session: {
      initialStatus: 'authenticated' as const,
      initialUser: {
        id: 'p1',
        name: 'Adoptante',
        email: 'adoptante@test.local',
        roles: [] as Role[],
        organizationId: 'person-org',
        accountType: 'person' as const,
      },
    },
  };
}

const target = '/adopciones/solicitar?organizationId=org-9&animalId=an-9&name=Michi&species=cat';
const MESSAGE = 'Tengo espacio, tiempo y experiencia cuidando gatos rescatados con cariño.';

afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const cont = () => fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pick = (group: RegExp, option: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: group })).getByLabelText(option));
const onStep = (n: number) => screen.findByText(`Paso ${n} de 8`, { exact: false });

async function fillAbout() {
  await onStep(1);
  type('Ciudad o municipio donde vives', 'Bogotá');
  pick(/Tipo de documento/, 'Cédula de ciudadanía');
  pick(/Cómo te enteraste/, 'Redes sociales');
  cont();
}
async function fillReference() {
  await onStep(2);
  type('Nombre de tu referencia', 'Ana Pérez');
  type('Parentesco o relación', 'Hermana');
  type('Teléfono', '300 123 4567');
  fireEvent.click(screen.getByLabelText(/aceptó que la contacten/));
  cont();
}
async function fillHome() {
  await onStep(3);
  pick(/Dónde vives/, 'Apartamento');
  pick(/La vivienda es/, 'Propia');
  type(/Cuántas personas viven/, '3');
  pick(/espacio suficiente/, 'Sí');
  type(/Dónde dormirá Michi/, 'En su cama, en la sala');
  cont();
}
async function fillFamily() {
  await onStep(4);
  pick(/Hay niños/, 'No');
  pick(/están de acuerdo/, 'Sí');
  pick(/sin compañía/, 'De 2 a 4 horas');
  cont();
}
async function fillExperience() {
  await onStep(5);
  pick(/otros animales actualmente/, 'No');
  pick(/Has tenido otros animales/, 'Sí');
  type(/Qué animales tuviste/, 'Una perrita que murió de vieja a los 15 años.');
  cont();
}
async function fillMotivation() {
  await onStep(6);
  type(/Por qué quieres adoptar a Michi/, MESSAGE);
  type(/Cuántos años crees/, '14');
  type(/dentro de 5 años/, 'Juntos, en la misma casa.');
  type(/qué harías/, 'Buscar un etólogo y tener paciencia.');
  cont();
}
async function fillCare() {
  await onStep(7);
  fireEvent.click(screen.getByLabelText('Visitas periódicas al veterinario'));
  fireEvent.click(screen.getByLabelText('Vacunación y vitaminas al día'));
  pick(/gastará al mes/, '$50.000 a $70.000');
  pick(/recursos para cubrir/, 'Sí');
  pick(/Esterilizarías/, 'Sí');
  pick(/fotos y videos/, 'Sí');
  cont();
}

/** Lo que el asistente debe enviar con las respuestas de arriba. */
const EXPECTED_DRAFT: QuestionnaireDraft = {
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
  householdAgrees: 'yes',
  enoughSpace: 'yes',
  sleepingPlace: 'En su cama, en la sala',
  hoursAlonePerDay: '2to4',
  hasCurrentPets: 'no',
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

function stubFetch(status = 201) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const isPost = String(input).endsWith('/adoptions') && init?.method === 'POST';
    const s = isPost ? status : 200;
    return Promise.resolve({
      ok: s < 400,
      status: s,
      headers: { get: () => null },
      json: async () => (isPost && s < 400 ? { id: 'req-1', status: 'new' } : {}),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const adoptionPosts = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/adoptions') && init?.method === 'POST',
  );

describe('AdoptionRequestPage', () => {
  it('shows the M03 catalog integration point when no animal is chosen', async () => {
    renderShell({ route: '/adopciones/solicitar', ...personSession() });
    expect(await screen.findByText('Elige un animal desde el catálogo')).toBeInTheDocument();
  });

  it('opens as a step-by-step wizard, one topic per step, starting with the applicant', async () => {
    renderShell({ route: target, ...personSession() });
    expect(await screen.findByText('Michi')).toBeInTheDocument();
    expect(screen.getByText('Paso 1 de 8', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Avance de la solicitud' })).toHaveAttribute(
      'aria-valuenow',
      '13',
    );
    expect(screen.getByRole('heading', { name: 'Empecemos por ti' })).toBeInTheDocument();
    // Account data comes prefilled.
    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Adoptante');
    expect(screen.getByLabelText('Correo')).toHaveValue('adoptante@test.local');
    // Every step is listed, and later ones cannot be skipped to.
    const steps = screen.getByRole('navigation', { name: 'Pasos de la solicitud' });
    for (const label of [
      'Sobre ti',
      'Tu referencia',
      'Tu hogar',
      'Familia y rutina',
      'Experiencia',
      'Motivación',
      'Cuidados',
      'Revisar y enviar',
    ]) {
      expect(within(steps).getByRole('button', { name: new RegExp(label) })).toBeInTheDocument();
    }
    expect(within(steps).getByRole('button', { name: /Cuidados/ })).toBeDisabled();
    // Ley 1581: no ID photo upload and no civil status; clauses belong to the contract.
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByText(/estado civil/i)).toBeNull();
    expect(screen.queryByText(/Acepto los Términos/i)).toBeNull();
  });

  it('does not advance with missing answers: it marks them and keeps the step', async () => {
    renderShell({ route: target, ...personSession() });
    await onStep(1);
    cont();
    expect(await screen.findByText('Escribe tu ciudad o municipio.')).toBeInTheDocument();
    expect(screen.getByLabelText('Ciudad o municipio donde vives')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByText(/Te faltan 3 respuestas en este paso/)).toBeInTheDocument();
    expect(screen.getByText('Paso 1 de 8', { exact: false })).toBeInTheDocument();
    // Fixing an answer clears its message live.
    type('Ciudad o municipio donde vives', 'Bogotá');
    expect(screen.queryByText('Escribe tu ciudad o municipio.')).toBeNull();
  });

  it('blocks submit and shows a specific message for an invalid email (T-URGENT-adoptions-form)', async () => {
    renderShell({ route: target, ...personSession() });
    await screen.findByText('Michi');

    const emailInput = await screen.findByLabelText('Correo', {}, { timeout: 5000 });
    fireEvent.change(emailInput, { target: { value: 'asdf' } });
    fireEvent.blur(emailInput);

    expect(await screen.findByText('Ingresa un correo válido.')).toBeInTheDocument();
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
  });

  it('the fields are inside a real <form> so a submit attempt cannot bypass validation', async () => {
    renderShell({ route: target, ...personSession() });
    await screen.findByText('Michi');

    const fullNameInput = await screen.findByLabelText('Nombre completo', {}, { timeout: 5000 });
    fireEvent.change(fullNameInput, { target: { value: '' } });
    const form = fullNameInput.closest('form');
    expect(form).toBeInTheDocument();

    fireEvent.submit(form as HTMLFormElement);

    expect(await screen.findByText('El nombre completo es obligatorio.')).toBeInTheDocument();
  });

  it('only asks the landlord question when the home is rented', async () => {
    renderShell({ route: target, ...personSession() });
    await fillAbout();
    await fillReference();
    await onStep(3);
    expect(screen.queryByText(/arrendador acepta mascotas/i)).toBeNull();
    fireEvent.click(screen.getByLabelText('En arriendo'));
    expect(screen.getByText(/arrendador acepta mascotas/i)).toBeInTheDocument();
  });

  it('keeps the voluntary health question optional', async () => {
    renderShell({ route: target, ...personSession() });
    await fillAbout();
    await fillReference();
    await fillHome();
    await onStep(4);
    expect(screen.getByLabelText('Prefiero no responder')).toBeInTheDocument();
    await fillFamily();
    // Advanced without answering allergies.
    expect(await onStep(5)).toBeInTheDocument();
  });

  it('walks every step, reviews, requires the Ley 1581 consent and posts the SAME body as before', async () => {
    const fetchMock = stubFetch();
    renderShell({ route: target, ...personSession() });
    await fillAbout();
    await fillReference();
    await fillHome();
    await fillFamily();
    await fillExperience();
    await fillMotivation();
    await fillCare();

    await onStep(8);
    expect(screen.getByRole('heading', { name: 'Revisa y envía' })).toBeInTheDocument();
    // The summary shows the answers, with an edit button per step.
    expect(screen.getByText('Bogotá')).toBeInTheDocument();
    expect(screen.getByText('Ana Pérez')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar Tu hogar' })).toBeInTheDocument();
    // Consent is never pre-checked.
    const consent = screen.getByLabelText(/Ley 1581 de 2012/);
    expect(consent).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));
    expect(
      await screen.findByText('Para evaluar tu solicitud necesitamos tu autorización.'),
    ).toBeInTheDocument();
    expect(adoptionPosts(fetchMock)).toHaveLength(0);

    fireEvent.click(consent);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

    expect(
      await screen.findByRole('heading', { name: '¡Solicitud registrada!' }),
    ).toBeInTheDocument();
    const posts = adoptionPosts(fetchMock);
    expect(posts).toHaveLength(1);
    const body = JSON.parse(String(posts[0]![1]!.body));
    expect(body).toEqual(
      JSON.parse(
        JSON.stringify({
          animalId: 'an-9',
          organizationId: 'org-9',
          animalSnapshot: { animalId: 'an-9', name: 'Michi', species: 'cat' },
          applicant: { fullName: 'Adoptante', email: 'adoptante@test.local' },
          message: MESSAGE,
          questionnaire: toQuestionnaireInput(EXPECTED_DRAFT),
        }),
      ),
    );
    // The draft is gone once the request is sent.
    expect(Object.keys(window.sessionStorage)).toHaveLength(0);
  });

  it('"Editar" from the review returns to the review after fixing that step', async () => {
    renderShell({ route: target, ...personSession() });
    await fillAbout();
    await fillReference();
    await fillHome();
    await fillFamily();
    await fillExperience();
    await fillMotivation();
    await fillCare();
    await onStep(8);

    fireEvent.click(screen.getByRole('button', { name: 'Editar Tu hogar' }));
    await onStep(3);
    fireEvent.click(screen.getByLabelText('Casa'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y volver al resumen' }));
    await onStep(8);
    expect(screen.getByText('Casa')).toBeInTheDocument();
  });

  it('keeps a draft in this tab and offers to start over', async () => {
    const first = renderShell({ route: target, ...personSession() });
    await onStep(1);
    type('Ciudad o municipio donde vives', 'Cali');
    expect(await screen.findByText('Borrador guardado', {}, { timeout: 3000 })).toBeInTheDocument();
    first.unmount();

    renderShell({ route: target, ...personSession() });
    expect(
      await screen.findByText('Recuperamos las respuestas que dejaste en esta pestaña.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Ciudad o municipio donde vives')).toHaveValue('Cali');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Empezar de cero' }));
    });
    expect(screen.getByLabelText('Ciudad o municipio donde vives')).toHaveValue('');
    await waitFor(() => expect(Object.keys(window.sessionStorage)).toHaveLength(0));
  });
});
