// Module: legal (términos, política de datos y aceptación versionada)
//
// Fuente única de los documentos legales publicados: la web los muestra y la API
// registra su aceptación con la MISMA versión y el MISMO hash. El texto vive en
// `docs/legal/<slug>/<version>.md` y es inmutable: cambiar una sola letra exige
// publicar una versión nueva (una prueba de la API compara el hash del archivo
// con el registrado aquí). Desde la versión 2026-12-10 los textos están aprobados
// por el dueño y se publican sin aviso de borrador.

import { type AccountType, Role } from './auth';

/** Documentos legales de la plataforma. */
export type LegalDocumentKey =
  | 'terms'
  | 'platform_scope'
  | 'org_terms'
  | 'member_terms'
  | 'privacy_policy'
  | 'data_authorization'
  | 'commercial_authorization'
  | 'ai_training_authorization'
  | 'privacy_notice'
  | 'cookies_policy';

/** Cómo se relaciona el usuario con el documento. */
export type LegalDocumentAcceptance =
  /** Debe aceptarse para tener cuenta (o para donar como invitado). */
  | 'required'
  /** Solo lo acepta quien habla por la organización (quien la registra o es
   *  su propietario/representante legal). */
  | 'required_organization'
  /** Solo lo acepta un miembro invitado al equipo con un cargo distinto de
   *  propietario: entra a la organización, pero no la obliga (aditivo). */
  | 'required_member'
  /** Autorización voluntaria, separada y revocable. */
  | 'optional'
  /** Se publica para informar; no se acepta. */
  | 'informative';

export interface LegalDocumentDescriptor {
  key: LegalDocumentKey;
  /** Segmento de URL de la página pública: `/legal/<slug>`. */
  slug: string;
  title: string;
  /** Fecha de la versión (YYYY-MM-DD); también es el nombre del archivo. */
  version: string;
  /** SHA-256 (hex) del archivo `docs/legal/<slug>/<version>.md`. */
  sha256: string;
  acceptance: LegalDocumentAcceptance;
  /** Si es `true`, la web marca el texto como borrador. Las versiones vigentes
   *  (2026-12-10) están aprobadas y van en `false`. */
  draft: boolean;
}

/** Documentos vigentes (una sola versión por documento). */
export const LEGAL_DOCUMENTS: readonly LegalDocumentDescriptor[] = [
  {
    key: 'terms',
    slug: 'terminos',
    title: 'Términos y condiciones de uso',
    version: '2026-12-10',
    sha256: '8cfecbfbc9e71e0f30ca5b130c6215b358cf07526add43ee881afc2f63116529',
    acceptance: 'required',
    draft: false,
  },
  {
    key: 'platform_scope',
    slug: 'alcance',
    title: 'Qué es y qué no es AdoptaFácil',
    version: '2026-12-10',
    sha256: 'd053420fd6bf98b329c72e2647fbb7bd03c73a51d717afc4fff3cf497122dea2',
    acceptance: 'required',
    draft: false,
  },
  {
    key: 'org_terms',
    slug: 'condiciones-organizaciones',
    title: 'Condiciones para organizaciones y acuerdo de tratamiento de datos',
    version: '2026-12-12',
    sha256: '2d9fabec282aa6554821acf36d8081db1b57f955da76a122ed9b1352b23994d6',
    acceptance: 'required_organization',
    draft: false,
  },
  {
    key: 'member_terms',
    slug: 'condiciones-miembros-equipo',
    title: 'Condiciones para miembros de un equipo',
    version: '2026-12-10',
    sha256: 'db3e51e35d772e42cd09949dded8643bdd3e1b34201daac44a1069a022752297',
    acceptance: 'required_member',
    draft: false,
  },
  {
    key: 'privacy_policy',
    slug: 'politica-de-datos',
    title: 'Política de tratamiento de datos personales',
    version: '2026-12-11',
    sha256: 'b5ee2fe0718f02cff6aa3b25a0cef4f2474456d8a05cd01f289d71c703a2fe5a',
    acceptance: 'required',
    draft: false,
  },
  {
    key: 'data_authorization',
    slug: 'autorizacion-datos',
    title: 'Autorización para el tratamiento de datos personales',
    version: '2026-12-10',
    sha256: 'c0a2ca7c0734474f34eb5af103362b2a09ce3ebc8ad7005145a201a90ea4bc54',
    acceptance: 'required',
    draft: false,
  },
  {
    key: 'commercial_authorization',
    slug: 'autorizacion-comercial',
    title: 'Autorización opcional para usos comerciales',
    version: '2026-12-10',
    sha256: 'e6a90600b7c8996c11f6b684a2fdb5ad992ca23c7cbe3683f696fedb8f289d4b',
    acceptance: 'optional',
    draft: false,
  },
  {
    key: 'ai_training_authorization',
    slug: 'autorizacion-ia',
    title: 'Autorización opcional para mejorar el producto y entrenar inteligencia artificial',
    version: '2026-12-10',
    sha256: '29b8ac6eaa0bfd8018ca7ee30b9fbd4e855749330f9a8aec23631cf9d69549ea',
    acceptance: 'optional',
    draft: false,
  },
  {
    key: 'privacy_notice',
    slug: 'aviso-de-privacidad',
    title: 'Aviso de privacidad',
    version: '2026-12-10',
    sha256: 'fb57773900ed2a009389fe5c2d011c4cbcfccd0401e3780777bb1d0267cf044b',
    acceptance: 'informative',
    draft: false,
  },
  {
    key: 'cookies_policy',
    slug: 'cookies',
    title: 'Política de cookies',
    version: '2026-12-10',
    sha256: '1a9d157e6449d2a80088f23e941d94b2fc26b5728f6d21cde2bd2f59f1f683b2',
    acceptance: 'informative',
    draft: false,
  },
];

/**
 * Casillas que ve el usuario. Cada casilla acepta uno o varios documentos y
 * ninguna viene marcada. La autorización de datos va SEPARADA de los términos
 * (Ley 1581 art. 9) y la comercial es opcional.
 */
export interface LegalConsentGroup {
  id: 'terms' | 'data' | 'organization' | 'member' | 'commercial' | 'ai';
  documents: readonly LegalDocumentKey[];
  optional: boolean;
  /** Solo se muestra a quien registra o representa la organización. */
  organizationOnly: boolean;
  /** Solo se muestra a un miembro invitado al equipo (aditivo). */
  memberOnly?: boolean;
}

export const LEGAL_CONSENT_GROUPS: readonly LegalConsentGroup[] = [
  { id: 'terms', documents: ['terms', 'platform_scope'], optional: false, organizationOnly: false },
  {
    id: 'data',
    documents: ['data_authorization', 'privacy_policy'],
    optional: false,
    organizationOnly: false,
  },
  { id: 'organization', documents: ['org_terms'], optional: false, organizationOnly: true },
  {
    id: 'member',
    documents: ['member_terms'],
    optional: false,
    organizationOnly: false,
    memberOnly: true,
  },
  {
    id: 'commercial',
    documents: ['commercial_authorization'],
    optional: true,
    organizationOnly: false,
  },
  {
    id: 'ai',
    documents: ['ai_training_authorization'],
    optional: true,
    organizationOnly: false,
  },
];

/** Una aceptación enviada por el cliente: documento + versión que vio. */
export interface LegalAcceptanceItem {
  key: LegalDocumentKey;
  version: string;
}

/** Por dónde llegó la aceptación (queda en el registro). */
export type LegalAcceptanceChannel =
  'registration' | 'reacceptance' | 'guest_donation' | 'preferences';

/** Un registro del historial de aceptaciones del usuario. Fechas ISO-8601 UTC. */
export interface LegalAcceptanceRecord {
  key: LegalDocumentKey;
  version: string;
  action: 'accepted' | 'revoked';
  channel: LegalAcceptanceChannel;
  createdAt: string;
}

/** `GET /legal/me`. */
export interface LegalStatus {
  /** Documentos obligatorios cuya versión vigente aún no ha aceptado. */
  pending: LegalDocumentKey[];
  /** Con qué papel acepta la cuenta (aditivo): propietario de la organización,
   *  miembro invitado al equipo o persona. Decide qué casillas se muestran. */
  audience?: LegalAudience;
  /** Si la autorización comercial opcional está vigente. */
  commercialAuthorized: boolean;
  /** Si la autorización opcional de mejora del producto e IA está vigente. */
  aiTrainingAuthorized: boolean;
  /** Historial completo, más reciente primero. */
  history: LegalAcceptanceRecord[];
}

/** `POST /legal/me/acceptances`. */
export interface AcceptLegalDocumentsInput {
  documents: LegalAcceptanceItem[];
}

/** Autorizaciones opcionales: se dan y se retiran desde "Mis autorizaciones". */
export function optionalLegalDocuments(): LegalDocumentKey[] {
  return LEGAL_DOCUMENTS.filter((d) => d.acceptance === 'optional').map((d) => d.key);
}

/** `POST /legal/me/revocations` — solo documentos opcionales. */
export interface RevokeLegalDocumentInput {
  key: LegalDocumentKey;
}

export function getLegalDocument(key: LegalDocumentKey): LegalDocumentDescriptor {
  const doc = LEGAL_DOCUMENTS.find((d) => d.key === key);
  if (!doc) throw new Error(`Unknown legal document: ${key}`);
  return doc;
}

export function getLegalDocumentBySlug(slug: string): LegalDocumentDescriptor | undefined {
  return LEGAL_DOCUMENTS.find((d) => d.slug === slug);
}

/**
 * Con qué papel acepta los documentos una cuenta:
 * - `person`: cuenta personal.
 * - `organization`: quien registra la organización o es su propietario /
 *   representante legal; acepta el contrato de servicio EN NOMBRE de ella.
 * - `member`: alguien invitado al equipo con otro cargo (administrador,
 *   operador, veterinario, voluntario, auditor, contador, revisor fiscal...).
 *   Entra a la cuenta de la organización pero NO la obliga, así que acepta las
 *   condiciones de miembro y nunca el contrato de la organización.
 */
export type LegalAudience = 'person' | 'organization' | 'member';

/**
 * Papel legal de una cuenta según su tipo y sus roles dentro de la
 * organización. Una cuenta de organización sin el rol de propietario es un
 * miembro del equipo (incluido el personal de plataforma).
 */
export function legalAudienceFor(
  accountType: AccountType,
  orgRoles: readonly string[],
): LegalAudience {
  if (accountType !== 'organization') return 'person';
  return orgRoles.includes(Role.Owner) ? 'organization' : 'member';
}

/**
 * Papel legal de quien acepta una invitación a un equipo: solo una invitación
 * con el cargo de propietario acepta en nombre de la organización.
 */
export function legalAudienceForInvitation(invitedRole: string): LegalAudience {
  return invitedRole === Role.Owner ? 'organization' : 'member';
}

/**
 * Documentos que una cuenta debe tener aceptados en su versión vigente. Recibe
 * el tipo de cuenta (`'organization'` = quien registra la organización) o el
 * papel legal ya resuelto con {@link legalAudienceFor} (aditivo: `'member'`).
 */
export function requiredLegalDocuments(audience: AccountType | LegalAudience): LegalDocumentKey[] {
  return LEGAL_DOCUMENTS.filter(
    (d) =>
      d.acceptance === 'required' ||
      (d.acceptance === 'required_organization' && audience === 'organization') ||
      (d.acceptance === 'required_member' && audience === 'member'),
  ).map((d) => d.key);
}

/** Documentos que debe aceptar quien entra por una invitación con ese cargo. */
export function requiredLegalDocumentsForInvitation(invitedRole: string): LegalDocumentKey[] {
  return requiredLegalDocuments(legalAudienceForInvitation(invitedRole));
}

/** Documentos que debe aceptar quien dona sin cuenta. */
export function requiredGuestLegalDocuments(): LegalDocumentKey[] {
  return LEGAL_DOCUMENTS.filter((d) => d.acceptance === 'required').map((d) => d.key);
}

/** Versión vigente de cada documento pedido, lista para enviar a la API. */
export function currentLegalAcceptanceItems(
  keys: readonly LegalDocumentKey[],
): LegalAcceptanceItem[] {
  return keys.map((key) => ({ key, version: getLegalDocument(key).version }));
}
