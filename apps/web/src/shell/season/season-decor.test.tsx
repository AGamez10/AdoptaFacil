import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { __setSeasonForTests } from './season';
import { SeasonBanner, SeasonFooterNote, SeasonGarland, SeasonHat } from './season-decor';

afterEach(() => {
  __setSeasonForTests(null);
  window.localStorage.clear();
});

const renderDecor = () =>
  render(
    <MemoryRouter>
      <SeasonBanner />
      <header style={{ position: 'relative' }}>
        <SeasonGarland />
        <SeasonHat>
          <span>logo</span>
        </SeasonHat>
      </header>
      <SeasonFooterNote />
    </MemoryRouter>,
  );

describe('decoración de temporada', () => {
  it('fuera de temporada no pinta nada extra', () => {
    const { container } = renderDecor();
    expect(screen.queryByRole('complementary', { name: /navidad/i })).toBeNull();
    expect(container.querySelector('.af-garland')).toBeNull();
    expect(container.querySelector('.af-hat')).toBeNull();
    expect(screen.getByText('logo')).toBeInTheDocument();
  });

  it('en Navidad pinta franja, guirnalda decorativa, gorro y saludo', () => {
    __setSeasonForTests('navidad');
    const { container } = renderDecor();
    expect(screen.getByRole('complementary', { name: /navidad/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ver animales/i })).toHaveAttribute('href', '/adoptar');
    expect(container.querySelector('.af-garland')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.af-hat svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(/Felices fiestas/)).toBeInTheDocument();
  });

  it('la franja se puede cerrar y no vuelve', () => {
    __setSeasonForTests('navidad');
    const first = renderDecor();
    fireEvent.click(screen.getByRole('button', { name: /ocultar aviso de navidad/i }));
    expect(screen.queryByRole('complementary', { name: /navidad/i })).toBeNull();
    first.unmount();
    renderDecor();
    expect(screen.queryByRole('complementary', { name: /navidad/i })).toBeNull();
  });
});
