import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { DonationCollectionStatus } from '@adoptafacil/contracts';
import { PaymentsActiveStatus } from './payments-connection-status';

function renderStatus(donations?: DonationCollectionStatus) {
  return render(
    <MemoryRouter>
      <PaymentsActiveStatus donations={donations} />
    </MemoryRouter>,
  );
}

describe('PaymentsActiveStatus: "Cobros activos" solo si de verdad cobra', () => {
  it('sin dato de la API (versión anterior) se mantiene como antes', () => {
    renderStatus();
    expect(screen.getByTestId('payments-active-status')).toHaveTextContent('Cobros activos');
  });

  it('persona jurídica habilitada: cobros activos a la cuenta de la organización', () => {
    renderStatus({ allowed: true, recipientKind: 'legal_entity' });
    expect(screen.getByTestId('payments-active-status')).toHaveTextContent(
      'cuenta de Mercado Pago de tu organización',
    );
    expect(screen.queryByTestId('payments-informal-cap')).not.toBeInTheDocument();
  });

  it('no formalizada habilitada: dice que recibe la persona responsable y muestra el tope', () => {
    renderStatus({
      allowed: true,
      recipientKind: 'natural_person',
      monthlyCap: 5_000_000,
      receivedThisMonth: 250_000,
    });
    expect(screen.getByTestId('payments-active-status')).toHaveTextContent('persona responsable');
    expect(screen.getByTestId('payments-informal-cap')).toHaveTextContent(/250\.000/);
    expect(screen.getByTestId('payments-informal-cap')).toHaveTextContent(/5\.000\.000/);
  });

  it('conectada pero sin la cédula aprobada: "Cobros en pausa" con el siguiente paso', () => {
    renderStatus({ allowed: false, blockedBy: 'identity_unverified' });
    expect(screen.queryByText('Cobros activos')).not.toBeInTheDocument();
    expect(screen.getByTestId('payments-blocked-status')).toHaveTextContent('Cobros en pausa');
    expect(screen.getByRole('link', { name: 'Subir la cédula' })).toHaveAttribute(
      'href',
      '/organizacion/documentos?subir=legal_representative_id',
    );
  });

  it('conectada pero sin aprobar o con el tope lleno: tampoco dice "Cobros activos"', () => {
    for (const blockedBy of ['not_approved', 'monthly_cap_reached', 'not_formal'] as const) {
      const { unmount } = renderStatus({ allowed: false, blockedBy, monthlyCap: 5_000_000 });
      expect(screen.queryByText('Cobros activos')).not.toBeInTheDocument();
      expect(screen.getByTestId('payments-blocked-status')).toBeInTheDocument();
      unmount();
    }
  });
});
