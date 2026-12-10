// Module: M04 adoptions · Contracts owner: @fabian
//
// Adoption request + evaluation (T-028a, §M04, RF10). First vertical cut:
//   - an authenticated PERSON applies to adopt a specific animal, and
//   - the owning organization evaluates the request on a kanban
//     (new → in_review → approved | rejected) with AUDITED transitions.
//
// SÓLO TIPOS (@adoptafacil/contracts se compila a CJS/ESM; los VALORES en runtime
// —máquina de estados, validación— viven en la api y en la feature web). El animal
// se referencia por contrato (`AnimalSummary`), NO se accede a las tablas de M03.
//
// Puntos de integración TIPADOS que este corte deja listos, sin implementar:
//   - `contractRef`  → T-028b (contrato/firma de adopción).
//   - `trackingRef`  → T-028c (seguimiento post-adopción).
//   - navegación pública del catálogo de animales adoptables → depende de que M03
//     publique `GET /public/organizations/:slug/animals` (dominio de @sebastian).
import type { AnimalSpecies } from './animals';
import type { AdoptionQuestionnaire, AdoptionQuestionnaireInput } from './adoptions-questionnaire';

/**
 * Estado de una solicitud de adopción (§M04). Flujo del tablero:
 *   `new` (Nueva) → `in_review` (En evaluación) → `approved` | `rejected`.
 * `approved`/`rejected` son terminales.
 */
export type AdoptionStatus = 'new' | 'in_review' | 'approved' | 'rejected';

/** Valores permitidos, para validación y UI (columnas del kanban). */
export const ADOPTION_STATUSES: readonly AdoptionStatus[] = [
  'new',
  'in_review',
  'approved',
  'rejected',
];

/**
 * Longitud mínima del mensaje del solicitante (RF10): obliga a una postulación
 * argumentada, no un clic. Es una decisión del documento base.
 */
export const ADOPTION_MESSAGE_MIN_LENGTH = 50;

/**
 * Datos de contacto del solicitante (persona autenticada). Dato personal bajo
 * Ley 1581: se almacena en el tenant de la organización (RLS), auditado, y NUNCA
 * se registra en claro en la auditoría.
 */
export interface AdoptionApplicant {
  fullName: string;
  email: string;
  phone?: string;
}

/**
 * Snapshot mínimo del animal capturado al crear la solicitud, para que el kanban
 * renderice sin depender de la disponibilidad de M03. La FUENTE DE VERDAD del
 * animal sigue siendo M03 (`AnimalSummary`); esto es solo una copia de conveniencia.
 */
export interface AdoptionAnimalSnapshot {
  animalId: string;
  name: string;
  species: AnimalSpecies;
  photoUrl?: string;
}

/**
 * Solicitud de adopción (§M04, RF10). Vive en el tenant de la organización dueña
 * del animal (multi-tenant + RLS). Creada por una PERSONA autenticada; evaluada
 * por la organización.
 */
export interface AdoptionRequest {
  id: string;
  /** Organización dueña del animal (ancla de tenant). */
  organizationId: string;
  /**
   * Nombre de la organización dueña del animal. Ausente en la mayoría de las
   * rutas (la org ya conoce su propio nombre); `GET /adoptions/mine` (F1-01) lo
   * resuelve para que la bandeja "Mis solicitudes" de la Persona no tenga que
   * hacer una consulta aparte por cada solicitud — mismo patrón que
   * `organizationName` en {@link Donation} (`GET /donations/mine`, S1-02).
   */
  organizationName?: string;
  /** Referencia al animal en M03 (por id; sin FK Prisma cross-módulo). */
  animalId: string;
  /** Copia de conveniencia para el tablero (fuente de verdad = M03). */
  animalSnapshot: AdoptionAnimalSnapshot;
  /** Usuario (persona) que postuló. */
  applicantUserId: string;
  /** Contacto del solicitante (Ley 1581). */
  applicant: AdoptionApplicant;
  /** Mensaje/motivación (≥ {@link ADOPTION_MESSAGE_MIN_LENGTH} caracteres). */
  message: string;
  /**
   * Respuestas del cuestionario estándar de evaluación (aditivo). Ausente en
   * las solicitudes enviadas antes de que existiera el cuestionario. Dato
   * personal (Ley 1581): solo lo ven la organización evaluadora y el titular.
   */
  questionnaire?: AdoptionQuestionnaire;
  status: AdoptionStatus;
  /** ISO-8601 UTC. */
  createdAt: string;
  /** ISO-8601 UTC. */
  updatedAt: string;
  // --- Puntos de integración tipados (no implementados en T-028a) ------------
  /** T-028b — referencia al contrato/firma de adopción, cuando exista. */
  contractRef?: string;
  /** T-028c — referencia al seguimiento post-adopción, cuando exista. */
  trackingRef?: string;
}

/** Proyección mínima para las tarjetas del kanban de evaluación. */
export interface AdoptionRequestSummary {
  id: string;
  animalId: string;
  animalName: string;
  applicantName: string;
  status: AdoptionStatus;
  /** ISO-8601 UTC. */
  createdAt: string;
}

/**
 * Entrada para crear una solicitud (persona autenticada). `organizationId` y
 * `animalSnapshot` provienen del catálogo público del portal (integración M03);
 * el backend fija `applicantUserId` desde el JWT (nunca del cliente).
 */
export interface CreateAdoptionRequestInput {
  animalId: string;
  organizationId: string;
  animalSnapshot: AdoptionAnimalSnapshot;
  applicant: AdoptionApplicant;
  message: string;
  /** Cuestionario estándar de evaluación (obligatorio en solicitudes nuevas). */
  questionnaire: AdoptionQuestionnaireInput;
}

/** Entrada para mover una solicitud de estado (evaluación por la organización). */
export interface TransitionAdoptionRequestInput {
  targetStatus: AdoptionStatus;
  /** Motivo (recomendado; útil para rechazo). Nunca datos sensibles. */
  reason?: string;
}

// ============================================================================
// T-028b · Contrato de adopción + firma electrónica (§M04, RF11)
//
// Materializa el seam `contractRef` de T-028a: tras APROBAR una solicitud, la
// organización genera un contrato con firmantes DINÁMICOS, cada firmante firma
// su parte vía un puerto SIMULABLE (`SignaturePort`), y al completarse todas las
// firmas se calcula el hash del payload canónico y el contrato se sella INMUTABLE
// (versionamiento documental, RNF05). El seguimiento post-adopción es T-028c.
//
// Marco legal declarado (RNF10): Ley 527/1999 (validez de la firma electrónica y
// del comercio electrónico) y Ley 1581/2012 (protección de datos personales).
// Tiempos ISO-8601 en UTC (RNF11); la hora Colombia es solo de presentación.
// ============================================================================

/**
 * Ley aplicable DECLARADA en todo contrato de adopción (RNF10): validez de la
 * firma electrónica (Ley 527/1999) y protección de datos personales (Ley
 * 1581/2012). Forma parte del payload canónico que se sella por hash.
 */
export const ADOPTION_CONTRACT_APPLICABLE_LAWS = ['Ley 527/1999', 'Ley 1581/2012'] as const;
export type AdoptionContractLaw = (typeof ADOPTION_CONTRACT_APPLICABLE_LAWS)[number];

/**
 * Estado del contrato (§M04, RF11):
 *   `draft` → `pending_signatures` → `signed` (TERMINAL, inmutable).
 *   `draft` | `pending_signatures` → `cancelled` (nunca desde `signed`).
 */
export type AdoptionContractStatus = 'draft' | 'pending_signatures' | 'signed' | 'cancelled';

export const ADOPTION_CONTRACT_STATUSES: readonly AdoptionContractStatus[] = [
  'draft',
  'pending_signatures',
  'signed',
  'cancelled',
];

/**
 * Rol de un firmante. Firmantes DINÁMICOS: como mínimo el representante de la
 * organización y el adoptante; se pueden añadir testigos u otros.
 */
export type AdoptionSignerRole =
  | 'organization_representative'
  | 'adopter'
  | 'witness'
  /** Responsable firmante del hogar (estudio v4 §B): firma junto al adoptante
   *  cuando este no alcanza la edad mínima de firma de la organización, y
   *  asume las obligaciones del contrato de forma solidaria. Aditivo. */
  | 'co_adopter';

/**
 * Un firmante del contrato (parte de la lista dinámica). `signedAt`/`signatureId`
 * se rellenan cuando esa parte firma (vía {@link SignaturePort}).
 */
export interface AdoptionContractSigner {
  /** Id estable del firmante dentro del contrato. */
  id: string;
  role: AdoptionSignerRole;
  /** Dato personal (Ley 1581): nunca se registra en claro en auditoría. */
  fullName: string;
  email: string;
  /** Usuario autenticado que firma esta parte (adoptante = `applicantUserId`). */
  userId?: string;
  /** ISO-8601 UTC en que firmó (ausente si pendiente). */
  signedAt?: string;
  /** Id de la firma emitido por el {@link SignaturePort} (ausente si pendiente). */
  signatureId?: string;
  /**
   * Referencia (clave opaca de `StoragePort`) a la imagen de firma dibujada/
   * subida, CIFRADA en reposo — solo para firmantes que no son
   * `organization_representative` (ese reutiliza en vivo la firma ya
   * registrada del representante legal, ver
   * `LegalRepresentativeService.getCurrentSignerForOrg`, nunca se duplica
   * aquí). Ausente mientras esa parte no ha firmado.
   */
  signatureFileRef?: string;
  /** SHA-256 (hex) de la imagen de firma ORIGINAL (antes de cifrar). */
  signatureHash?: string;
}

/** Firmante propuesto al generar (sin estado de firma todavía). */
export interface AdoptionContractSignerInput {
  role: AdoptionSignerRole;
  fullName: string;
  email: string;
  userId?: string;
}

/**
 * Datos variables del texto legal fijo del contrato (nuevo requerimiento:
 * implementar el texto REAL de "Contrato de Adopción.pdf" en vez de un
 * `terms` genérico). Editables por la organización mientras el contrato está
 * en `draft` y nadie ha firmado todavía (`AdoptionContractsService.updateData`);
 * se congelan en cuanto el representante firma. La mayoría se AUTO-RELLENAN
 * al generar el contrato desde datos que el sistema ya tiene (NIT/domicilio
 * de la organización, raza/sexo/edad del animal, cédula/domicilio del
 * adoptante) — la organización solo debe completar `weightKg` y
 * `healthStatusAtDelivery`, que no existen en ningún otro lugar del sistema,
 * y puede corregir cualquier otro campo que haya quedado vacío o incorrecto.
 */
export interface AdoptionContractData {
  /** "Cedente/Entregante: ... con domicilio en ___ y NIT ___". */
  organizationNit?: string;
  organizationAddress?: string;
  /** "Especie y raza: ___" (la especie ya está en `animal.species`). */
  animalBreed?: string;
  /** "Sexo: ___". */
  animalSex?: string;
  /** "Edad aproximada: ___ años". */
  animalAgeYears?: number;
  /** "Peso: ___ kg" — NUEVO dato, no existe en ningún otro lugar del sistema. */
  weightKg?: number;
  /** "Estado de salud al momento de la entrega: ___" — NUEVO dato. */
  healthStatusAtDelivery?: string;
  /** "identificado/a con cédula de ciudadanía nº ___". */
  adopterDocumentNumber?: string;
  /** "con domicilio en ___" (del adoptante). */
  adopterAddress?: string;
  /** "Durante los ___ meses (plazo pactado)" — default 6, siempre editable. */
  followUpMonths: number;
  /** "Firmado en ___" / "las partes fijan como domicilio la ciudad de ___". */
  signatureCity?: string;

  // --- Campos aditivos de la plantilla v2 (contrato revisado, estudio v4) ---
  // Todos opcionales: los contratos v1 ya sellados no los tienen y la
  // plantilla v1 nunca los lee.

  /** Razón social de la organización cedente (auto-rellenada al generar). */
  organizationName?: string;
  /** P1-10: `informal` (grupo sin personería jurídica, o en proceso de
   *  formalizarse) firma por medio de su responsable, una persona natural;
   *  `formal` (formalizada o ESAL) por medio de su representante legal.
   *  Ausente en contratos anteriores: se lee como `formal`. */
  organizationFormalization?: 'formal' | 'informal';
  /** Tipo de documento del adoptante (cédula, extranjería, PPT, pasaporte). */
  adopterDocumentType?: AdopterDocumentType;
  /** La organización confirmó la identidad y la edad con el documento original
   *  en la entrevista (sin guardar foto del documento). */
  identityDocumentVerified?: boolean;
  /** Edad mínima de firma que aplicó la organización a este contrato (18–30). */
  minimumSignerAge?: number;
  /** Identificación física del animal entregado. */
  animalIdentificationType?: AnimalIdentificationType;
  /** Número del microchip o de la placa (ausente si `none`). */
  animalIdentificationNumber?: string;
  /** El animal se entrega esterilizado. */
  animalSterilized?: boolean;
  /** Si NO se entrega esterilizado: meses que tiene el adoptante para
   *  esterilizarlo (TODO(client): plazo por organización). Sin valor, la
   *  cláusula queda sujeta a criterio del médico veterinario. */
  sterilizationCommitmentMonths?: number;
  /** Días de la semana de prueba previa (acta separada); ausente = sin prueba. */
  trialPeriodDays?: number;
  /** Plan de seguimiento elegido por el adoptante (estudio v4 §C). */
  followUpPlan?: AdoptionFollowUpPlan;
  /** Cuidador de respaldo (estudio v3/v4): nombre y celular. */
  backupCaregiverName?: string;
  backupCaregiverPhone?: string;
  /** El adoptante declara que informó al cuidador y obtuvo su autorización
   *  para entregar sus datos (Ley 1581). */
  backupCaregiverInformed?: boolean;
  /** Cuota de recuperación de gastos veterinarios pactada, en pesos (0 o
   *  ausente = sin cuota). Nunca es precio de venta. */
  recoveryFeeCop?: number;
}

/**
 * Datos OBLIGATORIOS del contrato: sin ellos el documento saldría con espacios
 * en blanco, así que no se puede firmar ni enviar a firmas. La lista es corta
 * a propósito (solo lo que el contrato imprime como identificación de las
 * partes, del animal y de la entrega); lo demás sigue siendo opcional.
 */
export interface AdoptionContractMissingField {
  field: keyof AdoptionContractData;
  label: string;
}

const hasText = (value: string | undefined): boolean =>
  typeof value === 'string' && value.trim().length > 0;

/** Devuelve los datos obligatorios que faltan (vacío = contrato completo). */
export function missingAdoptionContractFields(
  data: AdoptionContractData,
): AdoptionContractMissingField[] {
  const missing: AdoptionContractMissingField[] = [];
  const need = (ok: boolean, field: keyof AdoptionContractData, label: string): void => {
    if (!ok) missing.push({ field, label });
  };
  need(hasText(data.organizationName), 'organizationName', 'Nombre de la organización');
  // Un grupo sin personería jurídica no tiene NIT: solo se exige a la formal.
  if (data.organizationFormalization !== 'informal') {
    need(hasText(data.organizationNit), 'organizationNit', 'NIT de la organización');
  }
  need(hasText(data.organizationAddress), 'organizationAddress', 'Domicilio de la organización');
  need(hasText(data.animalSex), 'animalSex', 'Sexo del animal');
  need(typeof data.weightKg === 'number' && data.weightKg > 0, 'weightKg', 'Peso (kg)');
  need(
    hasText(data.healthStatusAtDelivery),
    'healthStatusAtDelivery',
    'Estado de salud al momento de la entrega',
  );
  need(
    hasText(data.adopterDocumentNumber),
    'adopterDocumentNumber',
    'Número de documento del adoptante',
  );
  need(hasText(data.adopterAddress), 'adopterAddress', 'Domicilio del adoptante');
  need(hasText(data.signatureCity), 'signatureCity', 'Ciudad de firma');
  if (data.animalIdentificationType === 'microchip' || data.animalIdentificationType === 'tag') {
    need(
      hasText(data.animalIdentificationNumber),
      'animalIdentificationNumber',
      'Número del microchip o placa',
    );
  }
  return missing;
}

/** Frase lista para mostrar: "Faltan datos obligatorios del contrato: A, B." */
export function describeMissingAdoptionContractFields(
  missing: readonly AdoptionContractMissingField[],
): string {
  return `Faltan datos obligatorios del contrato: ${missing.map((m) => m.label).join(', ')}.`;
}

/** Tipos de documento admitidos para el adoptante. */
export type AdopterDocumentType = 'CC' | 'CE' | 'PPT' | 'PA';
export const ADOPTER_DOCUMENT_TYPES: readonly AdopterDocumentType[] = ['CC', 'CE', 'PPT', 'PA'];

/** Identificación física del animal en la entrega (estudio v3 §3). */
export type AnimalIdentificationType = 'microchip' | 'tag' | 'none';
export const ANIMAL_IDENTIFICATION_TYPES: readonly AnimalIdentificationType[] = [
  'microchip',
  'tag',
  'none',
];

/**
 * Plan de seguimiento post-adopción (estudio v4 §C): `light` (por defecto) =
 * 1, 4 y 12 meses; `standard` ("acompañado") = 15 días, 1, 4 y 12 meses.
 */
export type AdoptionFollowUpPlan = 'light' | 'standard';
export const ADOPTION_FOLLOW_UP_PLANS: readonly AdoptionFollowUpPlan[] = ['light', 'standard'];
export const DEFAULT_FOLLOW_UP_PLAN: AdoptionFollowUpPlan = 'light';

/** Rango permitido para la edad mínima de firma por organización (estudio v4 §B). */
export const MIN_SIGNER_AGE_RANGE = { min: 18, max: 30 } as const;

/** Entrada para `PATCH /adoptions/contracts/:id/data` — cualquier subconjunto
 *  de {@link AdoptionContractData}; solo aplicable mientras el contrato está
 *  en `draft` y nadie ha firmado todavía. `null` borra el dato. */
export type UpdateAdoptionContractDataInput = {
  [K in keyof AdoptionContractData]?: AdoptionContractData[K] | null;
};

/** Default de {@link AdoptionContractData.followUpMonths} cuando se genera el
 *  contrato — 12 meses desde la plantilla v2 (estudio v3/v4: la mayoría de
 *  devoluciones llegan después de los 60 días). Los contratos v1 conservan el
 *  valor que ya tienen guardado. */
export const DEFAULT_FOLLOW_UP_MONTHS = 12;

/**
 * Contenido CANÓNICO y versionable del contrato: es exactamente lo que se serializa
 * de forma determinista y se sella por hash (RNF05). No incluye el estado de las
 * firmas (esas se acumulan aparte); sellar congela este contenido.
 */
export interface AdoptionContractPayload {
  requestId: string;
  organizationId: string;
  animalId: string;
  animal: AdoptionAnimalSnapshot;
  /** Dato personal del adoptante (Ley 1581). */
  applicant: AdoptionApplicant;
  /** Ley aplicable declarada (RNF10). */
  applicableLaws: readonly AdoptionContractLaw[];
  /** Notas/cláusulas adicionales OPCIONALES (campo libre; el texto legal del
   *  contrato en sí ya NO depende de esto — ver {@link AdoptionContractData}
   *  y la plantilla fija del contrato). Vacío por defecto. */
  terms: string;
  /** Datos variables del texto legal fijo — ver {@link AdoptionContractData}. */
  data: AdoptionContractData;
  /**
   * Versión del TEXTO legal con que se generó el contrato (aditivo). Entra al
   * sello por hash, así que liga cada firma al texto exacto que se mostró.
   * Ausente = `v1` (contratos generados antes de la plantilla revisada).
   */
  templateVersion?: AdoptionContractTemplateVersion;
}

/** Versiones del texto legal del contrato. `v1` = texto original del cliente;
 *  `v2` = texto revisado (octubre 2026). Ver `adoptions-contract-template.ts`. */
export type AdoptionContractTemplateVersion = 'v1' | 'v2';
export const CURRENT_ADOPTION_CONTRACT_TEMPLATE: AdoptionContractTemplateVersion = 'v2';

/**
 * Contrato de adopción (§M04, RF11). Vive en el tenant de la organización dueña
 * del animal (multi-tenant + RLS). Se genera desde una solicitud `approved`;
 * inmutable tras `signed` (payload sellado por {@link AdoptionContract.contentHash}).
 */
export interface AdoptionContract {
  id: string;
  /** Organización dueña del animal (ancla de tenant). */
  organizationId: string;
  /** Solicitud aprobada que originó el contrato (seam `contractRef` de T-028a). */
  requestId: string;
  animalId: string;
  /** Versión documental (RNF05); `1` en el primer corte. */
  version: number;
  status: AdoptionContractStatus;
  /** Firmantes dinámicos (≥ representante de la org + adoptante). */
  signers: AdoptionContractSigner[];
  /** Contenido canónico (fuente del hash). */
  payload: AdoptionContractPayload;
  /** SHA-256 hex del payload canónico; presente SOLO cuando `signed`. */
  contentHash?: string;
  /** ISO-8601 UTC. */
  createdAt: string;
  /** ISO-8601 UTC. */
  updatedAt: string;
  /** ISO-8601 UTC del sellado (presente cuando `signed`). */
  signedAt?: string;
}

/** Proyección mínima para listar/mostrar contratos junto al kanban. */
export interface AdoptionContractSummary {
  id: string;
  requestId: string;
  animalId: string;
  status: AdoptionContractStatus;
  version: number;
  /** Nº de firmantes que ya firmaron / total. */
  signedCount: number;
  signerCount: number;
  contentHash?: string;
  /** ISO-8601 UTC. */
  createdAt: string;
}

/**
 * Entrada para GENERAR el contrato de una solicitud aprobada. El representante de
 * la organización y el adoptante se derivan del actor y de la solicitud; aquí solo
 * se pueden añadir firmantes extra (p. ej. testigos) y las cláusulas.
 */
export interface GenerateAdoptionContractInput {
  /** Solicitud APROBADA para la que se genera el contrato. */
  requestId: string;
  additionalSigners?: AdoptionContractSignerInput[];
  /** Cláusulas del contrato (parametrizable; TODO(client)). */
  terms?: string;
}

/** Entrada para mover el contrato entre los estados que gestiona la organización. */
export interface TransitionAdoptionContractInput {
  targetStatus: Extract<AdoptionContractStatus, 'pending_signatures' | 'cancelled'>;
  /** Motivo (recomendado para cancelación). Nunca datos sensibles. */
  reason?: string;
}

/**
 * Entrada para firmar una parte: el firmante identificado por `signerId`.
 * `signatureBase64` (PNG sin el prefijo `data:`, igual que
 * `RegisterLegalRepresentativeInput.signatureBase64`) es OBLIGATORIO para
 * cualquier firmante que NO sea `organization_representative` (el
 * representante reutiliza su firma ya registrada, nunca dibuja una nueva
 * aquí) — validado en el SERVICIO, no en este schema, porque el rol del
 * firmante solo se conoce tras cargar el contrato.
 */
export interface SignAdoptionContractInput {
  signerId: string;
  signatureBase64?: string;
  signatureContentType?: string;
}

// --- SignaturePort (puerto SIMULABLE; interfaz publicada, wiring en la api) ---

/**
 * Petición de firma electrónica (Ley 527/1999) enviada al {@link SignaturePort}.
 * `documentHash` es el hash del payload canónico que el firmante atestigua.
 */
export interface AdoptionSignatureRequest {
  contractId: string;
  signerId: string;
  signerRole: AdoptionSignerRole;
  documentHash: string;
}

/** Resultado de una firma electrónica emitida por el {@link SignaturePort}. */
export interface AdoptionSignatureResult {
  signatureId: string;
  /** ISO-8601 UTC. */
  signedAt: string;
  /** Adaptador que emitió la firma (p. ej. `'fake-local'` en Ola 1). */
  provider: string;
}

/**
 * Puerto SIMULABLE de firma electrónica (hexagonal), LOCAL al módulo de adopciones
 * (no vive en core/). Ola 1: adaptador fake determinista; los proveedores reales
 * (Ley 527/1999) llegan detrás de esta MISMA interfaz sin tocar a los consumidores.
 */
export interface SignaturePort {
  sign(request: AdoptionSignatureRequest): Promise<AdoptionSignatureResult>;
}

// ============================================================================
// T-028c · Seguimiento post-adopción (§M04, RF12) — CIERRE de M04
//
// Materializa el seam `trackingRef` de T-028a: a partir de un contrato `signed`
// (T-028b) la organización programa HITOS de seguimiento (con fecha y cuestionario);
// el adoptante responde el cuestionario y sube evidencias (fotos) de SU adopción; un
// worker marca los hitos vencidos como `overdue` y emite una alerta. Sin IA de riesgo
// de abandono (diferida) y sin canales de notificación nuevos (reusa NotificationPort).
//
// Evidencias/fotos: StoragePort (core, por token). Alertas: NotificationPort + la
// cola BullMQ global. Tiempos ISO-8601 en UTC (RNF11); hora Colombia solo en UI.
// Datos personales del adoptante (Ley 1581): tenant-scoped (RLS), sin PII en claro
// en auditoría.
// ============================================================================

/**
 * Estado de un hito de seguimiento (§M04, RF12):
 *   `scheduled` → `completed` | `overdue`   (`completed` es TERMINAL).
 * Un hito `overdue` aún puede completarse tarde (`overdue` → `completed`). La alerta
 * se dispara al pasar a `overdue`.
 */
export type FollowUpMilestoneStatus = 'scheduled' | 'completed' | 'overdue';

export const FOLLOWUP_MILESTONE_STATUSES: readonly FollowUpMilestoneStatus[] = [
  'scheduled',
  'completed',
  'overdue',
];

/** Tipo de pregunta del cuestionario de un hito. */
export type FollowUpQuestionKind = 'text' | 'boolean' | 'photo';

export interface FollowUpQuestion {
  id: string;
  prompt: string;
  kind: FollowUpQuestionKind;
  required?: boolean;
}

/** Tipo de evidencia asociada a un hito. `video` es aditivo (2026-10-17). */
export type FollowUpEvidenceKind = 'photo' | 'questionnaire' | 'video';

/** Duración máxima del video de seguimiento (aprobada por el cliente el 2026-10-17). */
export const FOLLOWUP_VIDEO_MAX_SECONDS = 30;
/** Peso máximo por defecto del video de seguimiento, en MB. Configurable en el
 *  servidor (`FOLLOWUP_VIDEO_MAX_MB`). TODO(client): confirmar los 50 MB. */
export const FOLLOWUP_VIDEO_DEFAULT_MAX_MB = 50;
/** Formatos de video aceptados: los que graban las cámaras de los celulares. */
export const FOLLOWUP_VIDEO_CONTENT_TYPES = ['video/mp4', 'video/quicktime'] as const;

/**
 * Evidencia de un hito (foto vía StoragePort y/o respuestas del cuestionario).
 * `answers` es dato personal (Ley 1581): nunca se registra en claro en auditoría.
 */
export interface AdoptionFollowUpEvidence {
  id: string;
  milestoneId: string;
  kind: FollowUpEvidenceKind;
  answers?: Record<string, unknown>;
  /** URL de la foto o del video (resuelta por el StoragePort), si aplica.
   *  Con `kind: 'video'` apunta al video. */
  photoUrl?: string;
  /** Clave opaca de almacenamiento (StoragePort), si aplica. */
  storageRef?: string;
  submittedByUserId: string;
  /** ISO-8601 UTC. */
  createdAt: string;
}

/**
 * Hito de seguimiento post-adopción (§M04, RF12). Vive en el tenant de la
 * organización dueña del animal (multi-tenant + RLS). Se programa a partir de un
 * contrato `signed`; el adoptante responde/sube evidencia de SU adopción.
 */
export interface AdoptionFollowUpMilestone {
  id: string;
  organizationId: string;
  /** Contrato firmado que habilita el seguimiento (seam `trackingRef`). */
  contractId: string;
  requestId: string;
  /** Adoptante responsable (gate de identidad para responder). */
  adopterUserId: string;
  /** Dato personal del adoptante (Ley 1581). */
  adopterName: string;
  adopterEmail: string;
  title: string;
  questionnaire: FollowUpQuestion[];
  /** ISO-8601 UTC del vencimiento. */
  dueAt: string;
  status: FollowUpMilestoneStatus;
  /** ISO-8601 UTC (presente cuando `completed`). */
  completedAt?: string;
  /** ISO-8601 UTC. */
  createdAt: string;
  /** ISO-8601 UTC. */
  updatedAt: string;
  /** Evidencias asociadas (fotos/cuestionarios). */
  evidence: AdoptionFollowUpEvidence[];
}

/** Pregunta propuesta al programar (el backend asigna `id` si falta). */
export interface FollowUpQuestionInput {
  id?: string;
  prompt: string;
  kind: FollowUpQuestionKind;
  required?: boolean;
}

/** Entrada para PROGRAMAR un hito sobre un contrato firmado (rol de organización). */
export interface ScheduleFollowUpMilestoneInput {
  contractId: string;
  title: string;
  /** ISO-8601 UTC del vencimiento. */
  dueAt: string;
  questionnaire?: FollowUpQuestionInput[];
}

/**
 * Entrada para que el ADOPTANTE responda un hito: respuestas del cuestionario y/o
 * una foto (subida vía StoragePort). Por defecto marca el hito como completado.
 */
export interface SubmitFollowUpInput {
  answers?: Record<string, unknown>;
  /** Nombre de archivo de la foto a subir (StoragePort); opcional. */
  photoFilename?: string;
  /** Marcar el hito como completado (por defecto `true`). */
  complete?: boolean;
}

// ============================================================================
// Acta de ENTREGA del animal (ajuste 6). Con el contrato firmado, la
// organización registra la entrega (estado de salud, peso, foto obligatoria,
// lo entregado) y la app genera un código de 6 dígitos (también en QR). El
// adoptante lo confirma con su sesión abierta y, en una sola operación: se
// sella el acta, el animal pasa a "adoptado", se programan los hitos del plan
// del contrato y el adoptante recibe la ficha del animal (copia sellada).
// ============================================================================

/** pending_confirmation → confirmed (TERMINAL, inmutable) | cancelled. */
export type AdoptionDeliveryStatus = 'pending_confirmation' | 'confirmed' | 'cancelled';

/** Lo que la organización entrega junto con el animal (lista cerrada). */
export type AdoptionDeliveryItem =
  'vaccine_card' | 'food' | 'collar_leash' | 'bed' | 'toys' | 'medication' | 'documents';
export const ADOPTION_DELIVERY_ITEMS: readonly AdoptionDeliveryItem[] = [
  'vaccine_card',
  'food',
  'collar_leash',
  'bed',
  'toys',
  'medication',
  'documents',
];

/** Minutos de vigencia del código de confirmación (TODO(client): ajustable). */
export const ADOPTION_DELIVERY_CODE_TTL_MINUTES = 30;
/** Intentos fallidos antes de que la organización deba generar otro código. */
export const ADOPTION_DELIVERY_MAX_ATTEMPTS = 5;

/** Datos que registra la organización en el momento de la entrega. */
export interface AdoptionDeliveryDetails {
  /** Estado de salud al momento de la entrega (texto libre). */
  healthStatus: string;
  weightKg: number;
  /** Identidad del adoptante confirmada con el documento original (sin copia). */
  identityVerified: boolean;
  /** Microchip o placa verificados contra el contrato. */
  identificationChecked: boolean;
  items: AdoptionDeliveryItem[];
  /** Clave privada (StoragePort) de la foto del animal con su nuevo hogar. */
  photoRef: string;
}

/** Evento clínico tal como lo ve el adoptante: tipo y fechas, sin notas
 *  internas, costos, adjuntos ni datos del equipo. */
export interface AdoptionRecordClinicalEntry {
  /** Valor de `ClinicalEventType` (vaccine, sterilization, allergy, ...). */
  type: string;
  occurredAt: string;
  nextDueDate?: string;
}

/** Declaración de comportamiento vigente, sin datos de quien la firmó. */
export interface AdoptionRecordBehavior {
  reactivityNotes?: string;
  biteHistory: boolean;
  biteHistoryDetail?: string;
  childrenCompatibility: string;
  medicalConditionsRelevant?: string;
  declaredAt: string;
}

/**
 * FICHA del animal que recibe el adoptante: copia sellada al momento de la
 * entrega. La organización conserva su expediente completo; esto es solo lo
 * que importa para el cuidado.
 */
export interface AdoptionAnimalRecord {
  organizationName: string;
  animal: {
    id: string;
    name: string;
    species: string;
    sex: string;
    breed?: string;
    birthDate?: string;
    approximateAgeMonths?: number;
  };
  identification?: { type: AnimalIdentificationType; number?: string };
  sterilized?: boolean;
  /** Meses para esterilizar si se entregó sin esterilizar (del contrato). */
  sterilizationCommitmentMonths?: number;
  clinical: AdoptionRecordClinicalEntry[];
  behavior?: AdoptionRecordBehavior;
}

/** Hito que se programa al confirmar la entrega (desde el plan del contrato). */
export interface AdoptionDeliveryMilestonePlanItem {
  title: string;
  /** Plazo desde la confirmación, p. ej. "15 days", "4 months". */
  offset: string;
}

export interface AdoptionDelivery {
  id: string;
  organizationId: string;
  contractId: string;
  requestId: string;
  animalId: string;
  animalName: string;
  status: AdoptionDeliveryStatus;
  details: AdoptionDeliveryDetails;
  record: AdoptionAnimalRecord;
  milestonePlan: AdoptionDeliveryMilestonePlanItem[];
  /** SHA-256 hex del acta (detalles + ficha + plan) en forma canónica. */
  contentHash: string;
  /** Vigencia del código actual (UTC); null si ya no hay código activo. */
  codeExpiresAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

/** `POST /adoptions/deliveries` (org). */
export interface StartAdoptionDeliveryInput {
  contractId: string;
  /** Solo para contratos antiguos sellados sin estos datos: el acta copia el
   *  estado de salud y el peso del contrato firmado (deben ser idénticos). */
  healthStatus?: string;
  weightKg?: number;
  identityVerified: boolean;
  identificationChecked: boolean;
  items: AdoptionDeliveryItem[];
  photoRef: string;
}

/** Respuesta al iniciar la entrega o regenerar el código: el código se
 *  muestra UNA vez (y se envía por correo al adoptante); nunca se guarda en claro. */
export interface AdoptionDeliveryCodeIssued {
  delivery: AdoptionDelivery;
  code: string;
  /** Enlace que codifica el QR (página de confirmación del adoptante). */
  confirmUrl: string;
}

/** `POST /adoptions/deliveries/:id/confirm` (adoptante). */
export interface ConfirmAdoptionDeliveryInput {
  code: string;
}

/** `POST /adoptions/deliveries/photo-target` (org): dónde subir la foto. */
export interface AdoptionDeliveryPhotoTarget {
  storageRef: string;
  uploadUrl: string;
}
