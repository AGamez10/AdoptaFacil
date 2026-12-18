import {
  LostFoundFlagReason,
  LostFoundKind,
  LostFoundStatus,
  type PetSpecies,
} from '@adoptafacil/contracts';

/** Textos de Perdidos y encontrados. Hora Colombia solo en presentación. */

export const KIND_LABELS: Record<LostFoundKind, string> = {
  [LostFoundKind.Lost]: 'Perdido',
  [LostFoundKind.Found]: 'Encontrado',
};

/** Encabezado del cartel, en mayúsculas. */
export const KIND_POSTER_TITLE: Record<LostFoundKind, string> = {
  [LostFoundKind.Lost]: 'SE BUSCA',
  [LostFoundKind.Found]: 'ENCONTRADO',
};

export const SPECIES_LABELS: Record<PetSpecies, string> = {
  dog: 'Perro',
  cat: 'Gato',
  other: 'Otro animal',
};

export const STATUS_LABELS: Record<LostFoundStatus, string> = {
  [LostFoundStatus.Active]: 'Publicado',
  [LostFoundStatus.Reunited]: '¡Volvió a casa!',
  [LostFoundStatus.Closed]: 'Cerrado',
  [LostFoundStatus.Hidden]: 'Oculto en revisión',
};

export const FLAG_REASON_LABELS: Record<LostFoundFlagReason, string> = {
  [LostFoundFlagReason.Scam]: 'Piden dinero, códigos o datos (posible estafa)',
  [LostFoundFlagReason.Fake]: 'El aviso es falso',
  [LostFoundFlagReason.Offensive]: 'Contenido ofensivo o de maltrato',
  [LostFoundFlagReason.AlreadyHome]: 'El animal ya volvió a casa',
  [LostFoundFlagReason.Other]: 'Otro motivo',
};

const DATE_FORMAT = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/** `2026-12-07` → "7 de diciembre". La fecha ya viene en hora Colombia. */
export function happenedOnLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : DATE_FORMAT.format(parsed);
}

/** Hoy en Colombia (YYYY-MM-DD), para el valor inicial y el máximo del formulario. */
export function todayInColombia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
}

/** "Perdido el 7 de diciembre en Laureles, Medellín". */
export function whereAndWhen(report: {
  kind: LostFoundKind;
  happenedOn: string;
  neighborhood: string;
  city: string;
}): string {
  const verb = report.kind === LostFoundKind.Lost ? 'Se perdió' : 'Encontrado';
  return `${verb} el ${happenedOnLabel(report.happenedOn)} en ${report.neighborhood}, ${report.city}`;
}

export function isExpired(expiresAt: string, now: Date = new Date()): boolean {
  return Date.parse(expiresAt) <= now.getTime();
}

/** Días que le quedan a un aviso (0 si ya venció). */
export function daysLeft(expiresAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now.getTime()) / 86_400_000));
}

/** Título corto: "Tobby · Perro perdido" o "Gato encontrado". */
export function reportTitle(report: {
  kind: LostFoundKind;
  species: PetSpecies;
  petName?: string;
}): string {
  const base = `${SPECIES_LABELS[report.species]} ${KIND_LABELS[report.kind].toLowerCase()}`;
  return report.petName ? `${report.petName} · ${base}` : base;
}

/** Texto para compartir por WhatsApp. Nunca lleva el teléfono: solo el enlace. */
export function shareText(
  report: {
    kind: LostFoundKind;
    species: PetSpecies;
    petName?: string;
    happenedOn: string;
    neighborhood: string;
    city: string;
  },
  url: string,
): string {
  const head =
    report.kind === LostFoundKind.Lost
      ? `🔎 SE BUSCA: ${reportTitle(report)}`
      : `🏠 ENCONTRADO: ${reportTitle(report)}. ¿Es tuyo o de alguien que conoces?`;
  return `${head}\n${whereAndWhen(report)}.\nAyúdanos a compartir: ${url}`;
}

export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Enlace de WhatsApp a un número colombiano (agrega el 57 si falta). */
export function whatsappChatUrl(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const withCountry = digits.length === 10 && digits.startsWith('3') ? `57${digits}` : digits;
  return `https://wa.me/${withCountry}`;
}
