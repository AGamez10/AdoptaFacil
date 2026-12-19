import adoptionData from './guides.json';
import citizenData from './citizen-guides.json';

export interface GuideLink {
  label: string;
  to: string;
}

export interface GuideSection {
  heading: string;
  paragraphs: string[];
  links?: GuideLink[];
}

/** Fuente pública citada por una guía ciudadana. */
export interface GuideSource {
  label: string;
  url: string;
  /** Día en que se consultó la fuente (YYYY-MM-DD). */
  accessedAt: string;
}

/** Corrección publicada al pie de la guía (política editorial). */
export interface GuideCorrection {
  date: string;
  what: string;
}

/**
 * Plantilla que la persona llena y copia o imprime en su navegador. Nada de lo
 * que escribe se envía ni se guarda: no hay datos personales que tratar.
 */
export interface GuideTemplate {
  title: string;
  fields: { key: string; label: string; placeholder?: string; multiline?: boolean }[];
  /** Texto con marcadores {{key}}; un campo vacío deja el marcador entre corchetes. */
  body: string;
}

/** A dónde lleva el llamado a la acción del final de la guía. */
export type GuideCta = 'adopt' | 'register_org' | 'foster_interest' | 'volunteer';

export type GuideKind = 'adopcion' | 'ciudadana';

export interface Guide {
  slug: string;
  title: string;
  description: string;
  kind: GuideKind;
  species?: 'dog' | 'cat';
  /** Fecha de la última revisión del contenido (YYYY-MM-DD). */
  updated: string;
  intro: string;
  sections: GuideSection[];
  faq: { q: string; a: string }[];
  links?: GuideLink[];
  /** Solo guías ciudadanas: obligatorias para publicar. */
  sources?: GuideSource[];
  jurisdiction?: 'nacional' | 'bogota';
  cta?: GuideCta;
  template?: GuideTemplate;
  corrections?: GuideCorrection[];
}

type GuideData = Omit<Guide, 'kind'>;

/**
 * Guías públicas. Viven en JSON para que el prerender las lea igual: las de
 * adopción en `guides.json` y las del Centro ciudadano en `citizen-guides.json`.
 */
export const ADOPTION_GUIDES: Guide[] = (adoptionData as GuideData[]).map((guide) => ({
  ...guide,
  kind: 'adopcion',
}));
export const CITIZEN_GUIDES: Guide[] = (citizenData as GuideData[]).map((guide) => ({
  ...guide,
  kind: 'ciudadana',
}));
export const GUIDES: Guide[] = [...ADOPTION_GUIDES, ...CITIZEN_GUIDES];

export function guidePath(slug: string): string {
  return `/guias/${slug}`;
}

export function findGuide(slug: string | undefined): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}

/** Llena la plantilla; un campo vacío queda como [Etiqueta] para que se note. */
export function fillTemplate(template: GuideTemplate, values: Record<string, string>): string {
  return template.body.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const value = values[key]?.trim();
    if (value) return value;
    const field = template.fields.find((item) => item.key === key);
    return `[${field?.label ?? key}]`;
  });
}

/** Correo al que llegan las solicitudes de rectificación del Centro ciudadano. */
export const RECTIFICATION_EMAIL = 'adoptafacil.oficial@gmail.com';
/** Días hábiles en que se responde una solicitud de rectificación. */
export const RECTIFICATION_DAYS = 5;
