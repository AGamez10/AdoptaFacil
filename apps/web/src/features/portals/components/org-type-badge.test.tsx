import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrganizationType } from '@adoptafacil/contracts';
import { NewOrganizationBadge, OrgTypeBadge } from './org-type-badge';

/**
 * T-030 — org-type badge. Renders the human label when the type is present and,
 * deny-by-default, renders NOTHING when it is absent (never an empty/"undefined"
 * badge). Unknown values (forward-compat) fall back to the raw string.
 */
describe('OrgTypeBadge', () => {
  it('renders the human label when the type is present', () => {
    render(<OrgTypeBadge organizationType={OrganizationType.Shelter} />);
    expect(screen.getByTestId('org-type-badge')).toHaveTextContent('Refugio');
  });

  it('renders NOTHING when the type is absent (deny-by-default)', () => {
    const { container } = render(<OrgTypeBadge organizationType={undefined} />);
    expect(screen.queryByTestId('org-type-badge')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('falls back to the raw value for a type outside the enum (forward-compat)', () => {
    render(<OrgTypeBadge organizationType="cooperativa" />);
    expect(screen.getByTestId('org-type-badge')).toHaveTextContent('cooperativa');
  });
});

describe('NewOrganizationBadge', () => {
  it('avisa que la organización es nueva y está en verificación', () => {
    render(<NewOrganizationBadge isNew />);
    expect(screen.getByTestId('new-organization-badge')).toHaveTextContent(
      'Organización nueva · en verificación',
    );
  });

  it('no aparece para una organización ya aprobada', () => {
    const { container } = render(<NewOrganizationBadge isNew={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
