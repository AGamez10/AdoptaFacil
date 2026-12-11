import { Link, useLocation } from 'react-router-dom';
import { legalControllerFooterLine } from '@adoptafacil/contracts';
import { accessPathWithReturn, returnPathOf } from '../auth/return-to';
import {
  OFFICIAL_EMAIL,
  OFFICIAL_WHATSAPP_DISPLAY,
  officialMailtoUrl,
  officialWhatsappUrl,
} from '../../lib/contact';
import { useFeature } from '../capabilities';
import { openCookieSettings } from '../consent';
import { SeasonFooterNote } from '../season';
import { Brand } from './brand';
import styles from './public-footer.module.scss';

/**
 * Public footer, marca v3. Honesto: marca, los mismos enlaces reales del
 * navbar (solo módulos encendidos, Ola 1 R1-1), los canales oficiales de
 * contacto (D10) y los documentos legales. Sin redes ni boletín que
 * AdoptaFácil no tiene.
 */
export function PublicFooter() {
  const location = useLocation();
  const resources = useFeature('resources');
  const marketplace = useFeature('marketplace');
  const payments = useFeature('payments');
  return (
    <footer className={styles.footer}>
      <svg
        className={styles.footer__wave}
        viewBox="0 0 1440 48"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d="M0 48V24C240 0 480 0 720 20s480 24 720 0v28z" fill="currentColor" />
      </svg>
      <div className={styles.footer__inner}>
        <div className={styles.footer__brand}>
          <Brand inverse to="/" />
          <p className={styles.footer__tagline}>
            Infraestructura digital para el rescate animal en Colombia.
          </p>
          <address className={styles.footer__contact}>
            <a
              href={officialWhatsappUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.footer__link}
            >
              WhatsApp {OFFICIAL_WHATSAPP_DISPLAY}
            </a>
            <a href={officialMailtoUrl()} className={styles.footer__link}>
              {OFFICIAL_EMAIL}
            </a>
          </address>
        </div>

        <nav aria-label="Enlaces del pie de página" className={styles.footer__cols}>
          <div className={styles.footer__col}>
            <p className={styles.footer__title}>Ayudar</p>
            <Link to="/adoptar/perros" className={styles.footer__link}>
              Perros en adopción
            </Link>
            <Link to="/adoptar/gatos" className={styles.footer__link}>
              Gatos en adopción
            </Link>
            <Link to="/guias" className={styles.footer__link}>
              Guías para adoptar
            </Link>
            <Link to="/ayudar" className={styles.footer__link}>
              Cómo ayudar hoy
            </Link>
            <Link to="/campanas" className={styles.footer__link}>
              Campañas
            </Link>
            <Link to="/voluntariados" className={styles.footer__link}>
              Voluntariados
            </Link>
            {payments && (
              <Link to="/donaciones" className={styles.footer__link}>
                Donar
              </Link>
            )}
            {resources && (
              <Link to="/recursos" className={styles.footer__link}>
                Banco de recursos
              </Link>
            )}
            {marketplace && (
              <Link to="/marketplace" className={styles.footer__link}>
                Marketplace
              </Link>
            )}
          </div>
          <div className={styles.footer__col}>
            <p className={styles.footer__title}>Organizaciones</p>
            <Link to="/para-organizaciones" className={styles.footer__link}>
              Para organizaciones
            </Link>
            <Link to="/register" className={styles.footer__link}>
              Registrar mi organización
            </Link>
            <Link
              to={accessPathWithReturn('/login', returnPathOf(location))}
              className={styles.footer__link}
            >
              Ingresar
            </Link>
          </div>
          {/* Legal (Ley 1581): siempre a un clic desde cualquier página pública. */}
          <div className={styles.footer__col} aria-label="Legal" role="group">
            <p className={styles.footer__title}>Legal</p>
            <Link to="/legal/terminos" className={styles.footer__link}>
              Términos
            </Link>
            <Link to="/legal/politica-de-datos" className={styles.footer__link}>
              Tratamiento de datos
            </Link>
            <Link to="/legal/aviso-de-privacidad" className={styles.footer__link}>
              Aviso de privacidad
            </Link>
            <Link to="/legal/cookies" className={styles.footer__link}>
              Cookies
            </Link>
            <button
              type="button"
              onClick={openCookieSettings}
              className={`${styles.footer__link} ${styles['footer__link--button']}`}
            >
              Configurar cookies
            </button>
            <Link to="/legal/alcance" className={styles.footer__link}>
              Qué es y qué no es AdoptaFácil
            </Link>
            <a
              href="mailto:adoptafacil.oficial@gmail.com?subject=Reporte"
              className={styles.footer__link}
            >
              Reportar maltrato o contenido
            </a>
          </div>
        </nav>
      </div>
      <SeasonFooterNote className={styles.footer__season} />
      <p className={styles.footer__meta}>
        © {new Date().getFullYear()} AdoptaFácil · Hecho en Colombia para los animales que esperan
        hogar
        {/* Identidad del proveedor (Ley 1480 de 2011, art. 50): una sola fuente, LEGAL_CONTROLLER. */}
        <span className="mt-1 block" data-testid="footer-operator">
          {legalControllerFooterLine()}
        </span>
      </p>
    </footer>
  );
}
