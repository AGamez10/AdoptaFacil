import { Link } from 'react-router-dom';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import { STATIC_PAGES } from '../../../seo/page-meta.js';
import {
  CITIZEN_GUIDES,
  guidePath,
  RECTIFICATION_DAYS,
  RECTIFICATION_EMAIL,
} from '../../../seo/guides';
import { breadcrumbLd, itemListLd, useSeo } from '../../../seo/seo';
import styles from '../../guias/pages/guides.module.scss';

const TONES = ['sky', 'mint', 'sun', 'coral'] as const;

/**
 * Centro ciudadano (/ciudadano): guías prácticas con fuentes públicas.
 * Política del producto: aquí no se publican casos, denuncias ni respuestas a
 * derechos de petición de terceros, y no hay comentarios. La conversación vive
 * en las redes; la plataforma ofrece el paso útil y el camino al servicio.
 */
export function CitizenHubPage() {
  useSeo({
    ...STATIC_PAGES['/ciudadano'],
    path: '/ciudadano',
    jsonLd: [
      breadcrumbLd([
        { name: 'Inicio', path: '/' },
        { name: 'Centro ciudadano', path: '/ciudadano' },
      ]),
      itemListLd(
        CITIZEN_GUIDES.map((guide) => ({ name: guide.title, path: guidePath(guide.slug) })),
      ),
    ],
  });

  return (
    <div className="flex min-h-screen flex-col bg-[var(--af-cream)] text-[var(--af-ink)]">
      <PublicNavbar />
      <main className="flex-1">
        <header className={styles.hero}>
          <div className={styles.container}>
            <div className={styles.hero__copy}>
              <p className={styles.eyebrow}>Centro ciudadano de protección animal</p>
              <h1 className={styles.hero__title}>Qué hacer, a quién acudir y cómo pedirlo.</h1>
              <p className={styles.hero__lead}>
                Guías prácticas con fuentes públicas para proteger a un animal: denunciar maltrato,
                hacer un derecho de petición, pedir una historia clínica o formalizar tu refugio.
              </p>
            </div>
          </div>
        </header>

        <div className={styles.container}>
          <ul className={styles.list}>
            {CITIZEN_GUIDES.map((guide, index) => (
              <li key={guide.slug} className={styles.item} data-tone={TONES[index % TONES.length]}>
                <Link to={guidePath(guide.slug)} className={styles.item__link}>
                  <h2 className={styles.item__title}>{guide.title}</h2>
                  <p className={styles.item__text}>{guide.description}</p>
                  <span className={styles.item__more}>
                    {guide.template ? 'Leer la guía y usar la plantilla →' : 'Leer la guía →'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className={styles.narrow}>
          <aside className={styles.callout}>
            <p className={styles.callout__title}>¿Tienes un refugio o rescatas animales?</p>
            <p>
              Tu página web, tu catálogo de adopción, tus contratos y tu libro público de
              donaciones, gratis. También si aún no estás formalizado.
            </p>
            <Link to="/registra-tu-refugio" className={styles.callout__button}>
              Registra tu refugio
            </Link>
          </aside>

          <section
            id="politica-editorial"
            className={styles.article__section}
            aria-labelledby="politica-title"
          >
            <h2 id="politica-title">Política editorial</h2>
            <ul className={styles.principles}>
              <li>
                Publicamos guías prácticas y datos públicos. No publicamos denuncias ni casos.
              </li>
              <li>Cada guía cita sus fuentes públicas con enlace y fecha de consulta.</li>
              <li>No publicamos datos personales de particulares.</li>
              <li>Separamos lo que dice la norma o la fuente de nuestra explicación.</li>
              <li>Las correcciones se publican al pie de la guía, con su fecha.</li>
              <li>Nuestras guías son informativas y no reemplazan la asesoría de un abogado.</li>
            </ul>
          </section>

          <section className={styles.article__section} aria-labelledby="rectificacion-title">
            <h2 id="rectificacion-title">Solicitar una corrección</h2>
            <p>
              Si algo de lo que publicamos es inexacto o te afecta, escríbenos a{' '}
              <a href={`mailto:${RECTIFICATION_EMAIL}?subject=Solicitud%20de%20rectificaci%C3%B3n`}>
                {RECTIFICATION_EMAIL}
              </a>{' '}
              con el enlace de la página, lo que debe corregirse y el soporte. Respondemos en un
              plazo máximo de {RECTIFICATION_DAYS} días hábiles y, si procede, corregimos y lo
              dejamos anotado en la guía. Tratamos tus datos según nuestra{' '}
              <Link to="/legal/politica-de-datos">política de datos</Link>.
            </p>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
