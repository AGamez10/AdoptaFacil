import { Link, Navigate, useParams } from 'react-router-dom';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import {
  findGuide,
  GUIDES,
  guidePath,
  RECTIFICATION_EMAIL,
  type Guide,
  type GuideLink,
} from '../../../seo/guides';
import { GuideCtaCallout } from '../components/guide-cta';
import { GuideTemplateForm } from '../components/guide-template-form';
import { articleLd, breadcrumbLd, faqLd, useSeo } from '../../../seo/seo';
import styles from './guides.module.scss';

function Links({ links }: { links?: GuideLink[] }) {
  if (!links?.length) return null;
  return (
    <p className={styles.article__links}>
      {links.map((link) => (
        <Link key={link.to} to={link.to} className={styles.article__cta}>
          {link.label} →
        </Link>
      ))}
    </p>
  );
}

const colombiaDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Bogota',
  });

/** Dónde vive cada tipo de guía en la ruta de navegación. */
function hubOf(guide: Guide | undefined) {
  return guide?.kind === 'ciudadana'
    ? { name: 'Centro ciudadano', path: '/ciudadano' }
    : { name: 'Guías', path: '/guias' };
}

/** Fuentes, correcciones y canal de rectificación (política editorial). */
function Accountability({ guide }: { guide: Guide }) {
  if (guide.kind !== 'ciudadana') return null;
  return (
    <section className={styles.sources} aria-labelledby="sources-title">
      <h2 id="sources-title">Fuentes</h2>
      <ul>
        {(guide.sources ?? []).map((source) => (
          <li key={source.url}>
            <a href={source.url} target="_blank" rel="noopener noreferrer">
              {source.label}
            </a>{' '}
            <span>(consultada el {colombiaDay(source.accessedAt)})</span>
          </li>
        ))}
      </ul>
      {guide.corrections && guide.corrections.length > 0 && (
        <>
          <h3>Correcciones</h3>
          <ul>
            {guide.corrections.map((item) => (
              <li key={`${item.date}-${item.what}`}>
                {colombiaDay(item.date)}: {item.what}
              </li>
            ))}
          </ul>
        </>
      )}
      <p>
        Esta guía es informativa y no reemplaza la asesoría de un abogado. ¿Encontraste un error?
        Escríbenos a <a href={`mailto:${RECTIFICATION_EMAIL}`}>{RECTIFICATION_EMAIL}</a>. Lee
        nuestra <Link to="/ciudadano#politica-editorial">política editorial</Link>.
      </p>
    </section>
  );
}

/** Guía pública (/guias/:slug) con preguntas frecuentes y datos estructurados. */
export function GuidePage() {
  const { slug } = useParams();
  const guide = findGuide(slug);
  const path = guide ? guidePath(guide.slug) : '/guias';
  const hub = hubOf(guide);

  useSeo({
    title: guide?.title,
    description: guide?.description,
    path,
    type: 'article',
    jsonLd: guide
      ? [
          articleLd({ ...guide, path }),
          faqLd(guide.faq),
          breadcrumbLd([{ name: 'Inicio', path: '/' }, hub, { name: guide.title, path }]),
        ]
      : [],
  });

  if (!guide) return <Navigate to="/guias" replace />;
  const others = GUIDES.filter(
    (item) => item.slug !== guide.slug && item.kind === guide.kind,
  ).slice(0, 3);
  const updated = colombiaDay(guide.updated);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--af-cream)] text-[var(--af-ink)]">
      <PublicNavbar />
      <main className="flex-1">
        <article className={styles.article}>
          <div className={styles.narrow}>
            <nav aria-label="Ruta de navegación">
              <ol className={styles.crumbs}>
                <li>
                  <Link to="/">Inicio</Link>
                </li>
                <li>
                  <Link to={hub.path}>{hub.name}</Link>
                </li>
                <li>
                  <span aria-current="page">{guide.title}</span>
                </li>
              </ol>
            </nav>
            <h1 className={styles.article__title}>{guide.title}</h1>
            <p className={styles.article__meta}>Actualizada el {updated}</p>
            <p className={styles.article__intro}>{guide.intro}</p>

            {guide.sections.map((section) => (
              <section key={section.heading} className={styles.article__section}>
                <h2>{section.heading}</h2>
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                <Links links={section.links} />
              </section>
            ))}
            <Links links={guide.links} />

            <section className={styles.faq} aria-labelledby="faq-title">
              <h2 id="faq-title">Preguntas frecuentes</h2>
              {guide.faq.map((item) => (
                <details key={item.q} className={styles.faq__item}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </section>

            {guide.template && <GuideTemplateForm template={guide.template} />}

            <Accountability guide={guide} />

            <GuideCtaCallout cta={guide.kind === 'ciudadana' ? guide.cta : undefined} />
          </div>
        </article>

        {others.length > 0 && (
          <section className={styles.more} aria-labelledby="more-guides">
            <div className={styles.container}>
              <h2 id="more-guides" className={styles.more__title}>
                Sigue leyendo
              </h2>
              <ul className={styles.list}>
                {others.map((item) => (
                  <li key={item.slug} className={styles.item} data-tone="mint">
                    <Link to={guidePath(item.slug)} className={styles.item__link}>
                      <h3 className={styles.item__title}>{item.title}</h3>
                      <p className={styles.item__text}>{item.description}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
