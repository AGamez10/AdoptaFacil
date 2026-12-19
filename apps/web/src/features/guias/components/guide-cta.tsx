import { Link } from 'react-router-dom';
import type { GuideCta } from '../../../seo/guides';
import styles from '../pages/guides.module.scss';

/**
 * Llamado a la acción al final de cada guía. Hogar de paso todavía no existe
 * como flujo en la plataforma (ciclo de vida del animal, pendiente): mientras
 * tanto lleva a voluntariado, que sí existe.
 */
const CTAS: Record<GuideCta, { title: string; text: string; label: string; to: string }> = {
  adopt: {
    title: '¿Listo para conocerlos?',
    text: 'Perros y gatos de organizaciones de todo el país esperan un hogar.',
    label: 'Ver animales en adopción',
    to: '/adoptar',
  },
  register_org: {
    title: '¿Tienes un refugio o rescatas animales?',
    text: 'Tu página web, tu catálogo de adopción y tus contratos, gratis. También si aún no estás formalizado.',
    label: 'Registra tu refugio',
    to: '/registra-tu-refugio',
  },
  foster_interest: {
    title: 'Ayuda sin adoptar',
    text: 'Los refugios necesitan voluntarios y hogares temporales. Con tu cuenta ves los voluntariados de las organizaciones.',
    label: 'Crea tu cuenta y ofrece tu ayuda',
    to: '/register',
  },
  volunteer: {
    title: 'Ayuda sin adoptar',
    text: 'Los refugios necesitan voluntarios. Con tu cuenta ves los voluntariados de las organizaciones.',
    label: 'Crea tu cuenta y ofrece tu ayuda',
    to: '/register',
  },
};

/** Llamado de las guías de adopción (todas sobre perros), igual que antes. */
const ADOPTION_GUIDE_CTA = {
  title: '¿Listo para conocerlos?',
  text: 'Perros y gatos de organizaciones de todo el país esperan un hogar.',
  label: 'Ver perros en adopción',
  to: '/adoptar/perros',
};

export function GuideCtaCallout({ cta }: { cta?: GuideCta }) {
  const item = cta ? CTAS[cta] : ADOPTION_GUIDE_CTA;
  return (
    <aside className={styles.callout}>
      <p className={styles.callout__title}>{item.title}</p>
      <p>{item.text}</p>
      <Link to={item.to} className={styles.callout__button}>
        {item.label}
      </Link>
    </aside>
  );
}
