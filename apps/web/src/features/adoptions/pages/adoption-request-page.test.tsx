import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Role } from '@adoptafacil/contracts';
import { renderShell } from '../../../test-utils';

/**
 * T-028a — the person adoption-request form at `/adopciones/solicitar`. Enforces
 * the RF10 minimum message length in the UI; without a chosen animal it shows the
 * (typed) integration point with the M03 public catalog.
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

describe('AdoptionRequestPage', () => {
  it('shows the M03 catalog integration point when no animal is chosen', async () => {
    renderShell({ route: '/adopciones/solicitar', ...personSession() });
    expect(await screen.findByText('Elige un animal desde el catálogo')).toBeInTheDocument();
  });

  it('asks the standard evaluation questionnaire, without contract clauses', async () => {
    renderShell({ route: target, ...personSession() });
    expect(await screen.findByText('Michi')).toBeInTheDocument();

    for (const section of [
      '1. Sobre ti',
      '2. Tu hogar',
      '3. Tu experiencia con animales',
      '4. Tus expectativas',
      '5. Cuidados y recursos',
      '6. Tus datos',
    ]) {
      expect(screen.getByRole('heading', { name: section })).toBeInTheDocument();
    }
    // Ley 1581: no ID photo upload and no civil status; allergies are optional.
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByText(/estado civil/i)).toBeNull();
    expect(screen.getByLabelText('Prefiero no responder')).toBeInTheDocument();
    // Clauses belong to the contract, not to the request.
    expect(screen.queryByText(/Acepto los Términos/i)).toBeNull();
  });

  it('only asks the landlord question when the home is rented', async () => {
    renderShell({ route: target, ...personSession() });
    await screen.findByText('Michi');
    expect(screen.queryByText(/arrendador acepta mascotas/i)).toBeNull();
    fireEvent.click(screen.getByLabelText('En arriendo'));
    expect(screen.getByText(/arrendador acepta mascotas/i)).toBeInTheDocument();
  });

  it('an incomplete questionnaire is not sent: it marks what is missing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderShell({ route: target, ...personSession() });
    await screen.findByText('Michi');

    fireEvent.change(screen.getByLabelText(/Por qué quieres adoptar/i), {
      target: {
        value: 'Tengo espacio, tiempo y experiencia cuidando gatos rescatados con cariño.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

    expect(
      await screen.findByText('Escribe tu ciudad o municipio.', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Para evaluar tu solicitud necesitamos tu autorización.'),
    ).toBeInTheDocument();
    const posted = fetchSpy.mock.calls.some(
      ([url, init]) => String(url).includes('/adoptions') && init?.method === 'POST',
    );
    expect(posted).toBe(false);
    fetchSpy.mockRestore();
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
});
