// Module: lost-found · Perdidos y encontrados (temporada de pólvora, emergencias)
//
// Avisos de animales PERDIDOS (los publica su familia) y ENCONTRADOS (los publica
// quien lo recogió: una persona o una organización). Detrás del flag `lostFound`
// (FEATURE_LOST_FOUND, apagado por defecto), independiente de Comunidad.
//
// Reglas de datos y de seguridad (ver docs/perdidos-y-encontrados.md):
//   - El aviso vive en el tenant de quien lo publica (RLS normal). Publicar exige
//     cuenta: frena el spam y deja rastro de quién publica.
//   - El aviso se ve en público apenas se publica (un animal perdido no puede
//     esperar una revisión). La comunidad lo reporta y con 3 reportes de cuentas
//     distintas se oculta solo, hasta que la plataforma lo revise.
//   - El TELÉFONO nunca va en la vista pública: solo lo ve una cuenta con sesión,
//     y cada consulta queda auditada en el tenant de quien publicó.
//   - La ubicación es por barrio o zona, nunca una dirección exacta.
//   - La "señal particular" (`privateDetail`) solo la ve quien publicó: sirve para
//     comprobar que quien llama de verdad tiene (o es dueño de) el animal.
//   - No hay campo de recompensa, a propósito (las recompensas atraen estafas).
//   - Al cerrar el aviso (o marcarlo "volvió a casa") se borra el teléfono.
//   - Un aviso activo vence a los 30 días; quien lo publicó puede renovarlo.

import type { PetSpecies } from './community-directory';

/** Perdido (lo busca su familia) o encontrado (alguien lo tiene a salvo). */
export enum LostFoundKind {
  Lost = 'lost',
  Found = 'found',
}

export const LOST_FOUND_KINDS: readonly LostFoundKind[] = [LostFoundKind.Lost, LostFoundKind.Found];

/**
 * Estado del aviso.
 * - `active`   — publicado (puede haber vencido: ver `expiresAt`)
 * - `reunited` — el animal volvió a casa (se ve en público como final feliz)
 * - `closed`   — quien lo publicó lo cerró; ya no se ve en público
 * - `hidden`   — oculto por reportes o por la plataforma
 */
export enum LostFoundStatus {
  Active = 'active',
  Reunited = 'reunited',
  Closed = 'closed',
  Hidden = 'hidden',
}

/** Motivos para reportar un aviso. */
export enum LostFoundFlagReason {
  /** Piden dinero, códigos o datos: posible estafa. */
  Scam = 'scam',
  /** El aviso es falso o no es de un animal real. */
  Fake = 'fake',
  /** Lenguaje ofensivo, maltrato o contenido que no corresponde. */
  Offensive = 'offensive',
  /** El animal ya volvió a casa y el aviso sigue activo. */
  AlreadyHome = 'already_home',
  Other = 'other',
}

export const LOST_FOUND_FLAG_REASONS: readonly LostFoundFlagReason[] = [
  LostFoundFlagReason.Scam,
  LostFoundFlagReason.Fake,
  LostFoundFlagReason.Offensive,
  LostFoundFlagReason.AlreadyHome,
  LostFoundFlagReason.Other,
];

/** Máximo de fotos por aviso. */
export const LOST_FOUND_MAX_PHOTOS = 3;
/** Días que dura un aviso activo antes de vencer (renovable). */
export const LOST_FOUND_ACTIVE_DAYS = 30;
/** Reportes de cuentas distintas que ocultan un aviso solo. */
export const LOST_FOUND_AUTO_HIDE_FLAGS = 3;

/** `POST /lost-found` — lo que escribe quien publica. */
export interface CreateLostFoundReportInput {
  kind: LostFoundKind;
  species: PetSpecies;
  /** Nombre del animal (si se conoce). */
  petName?: string;
  /** Señas visibles: color, tamaño, collar, comportamiento. */
  description: string;
  /** Señal particular que NO se publica (para verificar a quien llame). */
  privateDetail?: string;
  department: string;
  city: string;
  /** Barrio o zona aproximada. Nunca una dirección exacta. */
  neighborhood: string;
  /** Fecha en que se perdió o se encontró (YYYY-MM-DD, hora Colombia). */
  happenedOn: string;
  /** Llaves de fotos subidas antes con `POST /lost-found/photos`. */
  photoRefs?: string[];
  contactName: string;
  /** Celular o WhatsApp de contacto. Nunca se publica en abierto. */
  contactPhone: string;
  /** Autorización expresa (Ley 1581): debe ser `true`. */
  consent: true;
}

/** `POST /lost-found/photos` — foto ya limpia de metadatos (GPS, cámara). */
export interface LostFoundPhotoUpload {
  storageRef: string;
  url: string;
}

export interface LostFoundPhoto {
  storageRef: string;
  url: string;
}

/** Quién publicó, tal como se muestra en público. */
export interface LostFoundPublisher {
  type: 'person' | 'organization';
  /** Primer nombre de la persona, o nombre de la organización aprobada. */
  name: string;
  /** Slug del portal de la organización (solo organizaciones aprobadas). */
  slug?: string;
}

/** Vista PÚBLICA de un aviso: sin teléfono ni señal particular. */
export interface LostFoundReportPublic {
  id: string;
  kind: LostFoundKind;
  species: PetSpecies;
  petName?: string;
  description: string;
  department: string;
  city: string;
  neighborhood: string;
  happenedOn: string;
  photos: LostFoundPhoto[];
  status: LostFoundStatus.Active | LostFoundStatus.Reunited;
  publisher: LostFoundPublisher;
  createdAt: string;
  expiresAt: string;
}

export interface LostFoundReportsPage<T = LostFoundReportPublic> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

/** `GET /lost-found/:id/contact` — solo con sesión; cada consulta se audita. */
export interface LostFoundContact {
  contactName: string;
  contactPhone: string;
}

/** Aviso visto por quien lo publicó. */
export interface LostFoundReport extends Omit<LostFoundReportPublic, 'status' | 'publisher'> {
  organizationId: string;
  status: LostFoundStatus;
  privateDetail?: string;
  contactName: string;
  /** Se borra al cerrar el aviso o marcarlo "volvió a casa". */
  contactPhone?: string;
  flagCount: number;
  moderationReason?: string;
  closedAt?: string;
  updatedAt: string;
}

/** Acciones de quien publicó sobre su aviso. */
export type LostFoundOwnerAction = 'reunited' | 'close' | 'renew';

export interface LostFoundOwnerActionInput {
  action: LostFoundOwnerAction;
}

/** `POST /lost-found/:id/flag` */
export interface FlagLostFoundReportInput {
  reason: LostFoundFlagReason;
  note?: string;
}

/** Aviso en la cola de moderación de la plataforma (sin teléfono). */
export interface LostFoundModerationItem extends LostFoundReportPublic {
  organizationId: string;
  moderationStatus: LostFoundStatus;
  flagCount: number;
  flagReasons: LostFoundFlagReason[];
  moderationReason?: string;
}

/** `PATCH /platform/lost-found/:id/moderate` — ocultar exige motivo. */
export interface ModerateLostFoundReportInput {
  decision: 'hide' | 'restore';
  reason?: string;
}
