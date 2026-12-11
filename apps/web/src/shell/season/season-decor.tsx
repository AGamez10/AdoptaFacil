import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { currentSeason } from './season';
import './season.css';

/** `true` en temporada navideña. */
export function useChristmas(): boolean {
  return currentSeason() === 'navidad';
}

/**
 * Guirnalda de luces que cuelga del borde inferior de una barra (la
 * navegación pública o el encabezado del panel). Decorativa: oculta para
 * lectores de pantalla y sin clics. Las luces titilan solo si la persona no
 * pidió movimiento reducido. El padre debe tener `position` distinto de static.
 */
export function SeasonGarland({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  if (!useChristmas()) return null;
  return <span aria-hidden="true" className="af-garland" data-tone={tone} />;
}

/** Nieve suave (copos SVG en dos capas) para una portada. El padre debe ser
 *  `position: relative; overflow: hidden`. Quieta con movimiento reducido. */
export function SeasonSnow() {
  if (!useChristmas()) return null;
  return <span aria-hidden="true" className="af-snow" />;
}

/** Gorro navideño sobre el logo. Envuelve la marca sin cambiar su tamaño. */
export function SeasonHat({ children }: { children: ReactNode }) {
  if (!useChristmas()) return <>{children}</>;
  return (
    <span className="af-hat">
      {children}
      <svg className="af-hat__svg" viewBox="0 0 40 32" aria-hidden="true" focusable="false">
        <path
          d="M5 25 C9 12 18 3 29 4 C33 4.5 35 8 34 12 C31 9 27 9 25 12 L23 25 Z"
          fill="#C8302F"
        />
        <path d="M23 25 L25 12 C27 9 31 9 34 12 C33 16 30 19 28 21 Z" fill="#A3242A" />
        <rect x="2" y="22" width="25" height="8" rx="4" fill="#FFFDF8" />
        <rect x="2" y="22" width="25" height="8" rx="4" fill="none" stroke="#E9E2D6" />
        <circle cx="34" cy="13" r="4.5" fill="#FFFDF8" stroke="#E9E2D6" />
      </svg>
    </span>
  );
}

const BANNER_KEY = `af-season-banner-navidad-${new Date().getFullYear()}`;

/**
 * Franja de temporada sobre la navegación pública: una invitación corta y
 * sobria ("Esta Navidad, regala un hogar") con un solo enlace. Se puede
 * cerrar y no vuelve en el resto de la temporada en ese navegador.
 */
export function SeasonBanner() {
  const christmas = useChristmas();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (!christmas) return;
    try {
      setHidden(window.localStorage.getItem(BANNER_KEY) === '1');
    } catch {
      setHidden(false);
    }
  }, [christmas]);
  if (!christmas || hidden) return null;
  const close = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(BANNER_KEY, '1');
    } catch {
      /* sin almacenamiento: solo se oculta en esta vista */
    }
  };
  return (
    <aside className="af-season-banner" aria-label="Navidad en AdoptaFácil">
      <div className="af-season-banner__row">
        <svg className="af-season-banner__icon" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 2 L13.4 5.6 L17 6 L14.2 8.3 L15 12 L12 10 L9 12 L9.8 8.3 L7 6 L10.6 5.6 Z"
            fill="currentColor"
          />
          <path d="M12 11 L18 19 H6 Z" fill="currentColor" opacity=".55" />
          <rect x="11" y="19" width="2" height="3" fill="currentColor" opacity=".55" />
        </svg>
        <p className="af-season-banner__text">
          <strong>Esta Navidad, regala un hogar.</strong>
          <span className="af-season-banner__more"> Adopta o apoya a un refugio de Colombia.</span>
        </p>
        <Link to="/adoptar" className="af-season-banner__link">
          Ver animales<span aria-hidden="true"> →</span>
        </Link>
        <button type="button" className="af-season-banner__close" onClick={close}>
          <span className="sr-only">Ocultar aviso de Navidad</span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </aside>
  );
}

/** Línea de buenos deseos para el pie de página. */
export function SeasonFooterNote({ className }: { className?: string }) {
  if (!useChristmas()) return null;
  return (
    <p className={className ? `af-season-note ${className}` : 'af-season-note'}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="af-season-note__icon">
        <path
          d="M12 2l1.2 2.8L16 5l-2.2 1.8.7 2.9L12 8.2 9.5 9.7l.7-2.9L8 5l2.8-.2z"
          fill="#E8B84A"
        />
        <path d="M12 8l6 8h-3l4 5H5l4-5H6z" fill="#2F8F5B" />
      </svg>
      Felices fiestas de parte de todo el equipo de AdoptaFácil y de los refugios que nos acompañan.
    </p>
  );
}
