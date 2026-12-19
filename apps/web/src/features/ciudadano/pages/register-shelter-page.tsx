import { Link } from 'react-router-dom';
import { PLAN_ALWAYS_INCLUDED } from '@adoptafacil/contracts';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import { STATIC_PAGES } from '../../../seo/page-meta.js';
import { guidePath } from '../../../seo/guides';
import { breadcrumbLd, useSeo } from '../../../seo/seo';
import styles from '../../guias/pages/guides.module.scss';

const STEPS = [
  'Crea la cuenta de tu organización con tu correo. Toma unos minutos.',
  'Completa tu perfil y sube tus documentos, si los tienes. Si eres rescatista independiente o aún no estás formalizado, también puedes empezar.',
  'Nuestro equipo revisa tu registro. Cuando quede aprobado, tu portal y tus animales aparecen en el catálogo público.',
];

/**
 * Página de campaña "Registra tu refugio" (/registra-tu-refugio). Lo que
 * promete sale de `PLAN_ALWAYS_INCLUDED`, la misma lista que muestra la
 * pantalla de planes, para que la campaña no prometa algo que el producto no da.
 */
export function RegisterShelterPage() {
  useSeo({
    ...STATIC_PAGES['/registra-tu-refugio'],
    path: '/registra-tu-refugio',
    jsonLd: [
      breadcrumbLd([
        { name: 'Inicio', path: '/' },
        { name: 'Registra tu refugio', path: '/registra-tu-refugio' },
      ]),
    ],
  });

  return (
    <div className="flex min-h-screen flex-col bg-[var(--af-cream)] text-[var(--af-ink)]">
      <PublicNavbar />
      <main className="flex-1">
        <header className={styles.hero}>
          <div className={styles.container}>
            <div className={styles.hero__copy}>
              <p className={styles.eyebrow}>Para refugios, fundaciones y rescatistas</p>
              <h1 className={styles.hero__title}>Registra tu refugio. Es gratis.</h1>
              <p className={styles.hero__lead}>
                Una página propia para tus animales, adopciones con contrato y un libro público de
                lo que recibes, para que tu comunidad vea en qué se usa cada aporte.
              </p>
              <p style={{ marginTop: '1.5rem' }}>
                <Link to="/register" className={styles.callout__button}>
                  Crear la cuenta de mi organización
                </Link>
              </p>
            </div>
          </div>
        </header>

        <div className={styles.narrow}>
          <section className={styles.article__section} aria-labelledby="incluye-title">
            <h2 id="incluye-title">Incluido gratis, siempre</h2>
            <ul className={styles.principles}>
              {PLAN_ALWAYS_INCLUDED.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          <section className={styles.article__section} aria-labelledby="pasos-title">
            <h2 id="pasos-title">Cómo funciona</h2>
            <ol className={styles.principles}>
              {STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>

          <section className={styles.article__section} aria-labelledby="transparencia-title">
            <h2 id="transparencia-title">Transparencia que empieza por casa</h2>
            <p>
              Cada organización en AdoptaFácil tiene un libro público con las donaciones que recibe.
              Es la forma más simple de demostrarle a tu comunidad que su ayuda llega.
            </p>
          </section>

          <aside className={styles.callout}>
            <p className={styles.callout__title}>¿Aún no estás formalizado?</p>
            <p>Puedes registrarte igual. Y si quieres dar el paso, te contamos cómo.</p>
            <Link
              to={guidePath('como-registrar-una-fundacion-animalista-en-colombia')}
              className={styles.callout__button}
            >
              Cómo registrar una fundación
            </Link>
          </aside>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
