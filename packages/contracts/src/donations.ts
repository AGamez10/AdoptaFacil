// Module: M05 donations · Contracts owner: @fabian
//
// P1 pitch (cliente): una Persona dona a una organización, ve cuánto paga antes
// de pagar y, al aprobarse el pago, se emite un RECIBO automático. Los montos
// salen de `computeBreakdown` (`./payments`), la ÚNICA fuente de la cuenta
// (checkout y recibo muestran lo mismo).
//
// Decisiones cerradas (NO reabrir): Mercado Pago con la cuenta propia de la
// organización (ADR-PAG-003), cobro directo SIN custodia, SIN
// split, comisión de AdoptaFácil 0 % (decisión del dueño). La tarifa de Mercado
// Pago la fija Mercado Pago sobre la cuenta de la organización y no se estima
// aquí. COP en pesos enteros.

import type { LegalAcceptanceItem } from './legal';
import type { FormalizationState } from './org';
import type { PaymentBreakdown, PaymentConcept, PaymentCurrency } from './payments';

/**
 * Máquina de estados de la DONACIÓN (subconjunto de `PaymentStatus` relevante para
 * M05): `pending → approved | declined`. `approved` es terminal y dispara el recibo;
 * `declined` es terminal sin recibo. `voided`/`refund` (§24) están en pausa y NO
 * entran en este corte.
 */
export type DonationStatus = 'pending' | 'approved' | 'declined';

/** Todos los estados de donación (para validación en runtime, p. ej. zod). */
export const DONATION_STATUSES: readonly DonationStatus[] = ['pending', 'approved', 'declined'];

/**
 * Transiciones permitidas por estado — espejo de la máquina de estados del backend
 * (la API es la autoridad; el frontend solo la usa para decidir qué mostrar).
 * `pending` avanza a `approved`/`declined`; los terminales no avanzan.
 */
export const DONATION_TRANSITIONS: Record<DonationStatus, readonly DonationStatus[]> = {
  pending: ['approved', 'declined'],
  approved: [],
  declined: [],
};

/** ¿Es válido mover una donación de `from` a `to`? */
export function canTransitionDonation(from: DonationStatus, to: DonationStatus): boolean {
  return DONATION_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Monto mínimo de una donación (COP, pesos enteros). Parametrizable: TODO(client). */
export const MIN_DONATION_AMOUNT = 1000;

/**
 * Monto máximo de una donación en línea (COP, pesos enteros): 100 millones.
 * Evita un 500 con montos fuera del entero de Postgres (auditoría 2026-11-24,
 * PAY-3) y frena errores de digitación. Parametrizable: TODO(client).
 */
export const MAX_DONATION_AMOUNT = 100_000_000;

/**
 * Contacto del donante que se persiste con la donación y se sella en el recibo
 * (dato personal Ley 1581 — nunca en claro en auditoría). Espeja `PaymentPayer` de
 * M15 más el nombre visible del recibo.
 */
export interface DonationDonor {
  fullName?: string;
  email?: string;
  documentId?: string;
}

/**
 * DONACIÓN (dato de negocio tenant-scoped: lleva `organizationId` y RLS). Los montos
 * son pesos enteros COP; `breakdown` es el desglose auditable calculado por
 * `computeBreakdown` (RNF12), no aritmética propia.
 */
export interface Donation {
  id: string;
  /** Organización BENEFICIARIA (dueña del recaudo). */
  organizationId: string;
  /**
   * Nombre visible de la organización beneficiaria. Opcional y aditivo: solo
   * `GET /donations/mine` lo resuelve (S1-02, bandeja "mis donaciones" del
   * donante, que no conoce el nombre por fuera de este id); el resto de rutas
   * (creación, webhook, `donations/received`) lo dejan `undefined`.
   */
  organizationName?: string;
  /**
   * Persona autenticada que donó (fijada por el backend desde el JWT), o `null`
   * para un donante INVITADO (checkout de invitado — donar no requiere cuenta
   * ni login).
   */
  donorUserId: string | null;
  /** Para qué es la donación (P1: la organización; forward-compat animal/campaña). */
  concept: PaymentConcept;
  /** Pesos que la Persona dona (lo mismo que se le cobra). */
  intendedAmount: number;
  /** Pesos que efectivamente se cobran al instrumento del donante. */
  amountCharged: number;
  currency: PaymentCurrency;
  /** Desglose itemizado y auditable (fuente única: `computeBreakdown`). */
  breakdown: PaymentBreakdown;
  /** Id del recaudo en el PaymentPort (correlación con el webhook). */
  collectionId: string;
  status: DonationStatus;
  /** Contacto del donante (opcional; dato personal). */
  payer?: DonationDonor;
  /**
   * "Donación anónima frente a la organización": cuando es `true`,
   * `GET /donations/received` nunca expone `payer`/`receipt.donor` a la
   * organización beneficiaria. AdoptaFácil sigue conservando el dato real
   * internamente (legal/certificado) — esto NO afecta lo persistido.
   */
  anonymous: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * URL del checkout de MercadoPago (Checkout Pro) donde el donante completa
   * el pago. Aditivo y EFÍMERO a propósito: solo viaja en la respuesta de
   * `POST /donations` (justo tras crearla) — NUNCA se persiste en la fila ni
   * se vuelve a poblar al releer la donación (`/donations/mine`,
   * `/donations/received`, el acceso de invitado, etc. la dejan `undefined`).
   * Un link de checkout de MercadoPago es de corta vida; el flujo de
   * "consultar mi donación más tarde" ya está cubierto por el recibo/
   * certificado y, para un invitado, el magic link por correo — nunca por
   * este campo. El frontend redirige el navegador aquí (`window.location.href`)
   * en vez de mostrar la pantalla de "gracias" localmente.
   */
  paymentLinkUrl?: string;
}

/**
 * RECIBO automático de la donación (P1). Documento autoconsistente: sella el donante,
 * el monto pretendido y el desglose en el momento de la aprobación. Es idempotente
 * por `dedupKey` (un webhook repetido NO emite un segundo recibo). NO es el
 * certificado tributario / exógena 2575 (superficie mayor, fuera de esta tarea).
 */
export interface DonationReceipt {
  id: string;
  organizationId: string;
  donationId: string;
  /** Clave de deduplicación del webhook que emitió el recibo (único). */
  dedupKey: string;
  /** Donante sellado en el recibo. */
  donor: DonationDonor;
  intendedAmount: number;
  /** Desglose sellado (idéntico al de la donación). */
  breakdown: PaymentBreakdown;
  /** UTC de emisión (hora Colombia solo en presentación). */
  issuedAt: string;
}

/** Donación con su recibo (presente solo cuando `status === 'approved'`). */
export interface DonationWithReceipt extends Donation {
  receipt?: DonationReceipt;
}

/**
 * Alta de una donación por una Persona autenticada. El backend calcula el desglose
 * con `computeBreakdown` (no se confía en montos del cliente salvo `intendedAmount`)
 * y procesa el recaudo vía PaymentPort. `idempotencyKey` evita duplicar la donación
 * y el cobro ante un reintento.
 */
export interface CreateDonationInput {
  /** Organización beneficiaria. */
  organizationId: string;
  /** Pesos enteros que la Persona dona (> 0). */
  intendedAmount: number;
  /** Concepto; por defecto la propia organización (P1). */
  concept?: PaymentConcept;
  /**
   * Contacto del donante (opcional para una Persona autenticada — se puede
   * prellenar de la sesión; REQUERIDO al menos `email` para un donante
   * INVITADO, validado en el servicio, no aquí, porque depende del actor).
   */
  payer?: DonationDonor;
  /** Clave idempotente provista por el cliente. */
  idempotencyKey: string;
  /** "¿Donar de forma anónima frente a la organización?" (default `false`). */
  anonymous?: boolean;
  /**
   * ADDITIVE: términos y autorización de datos aceptados por un donante
   * INVITADO (sin cuenta). La API los exige en su versión vigente
   * (`requiredGuestLegalDocuments`) cuando no hay sesión; una Persona
   * autenticada ya los aceptó al registrarse y no los envía.
   */
  legalAcceptances?: LegalAcceptanceItem[];
  /**
   * ADDITIVE: el donante leyó y aceptó que la donación llega a una PERSONA
   * NATURAL (rescatista u hogar de paso no formalizado), sin certificado
   * tributario. La API lo EXIGE (`true`) cuando la organización no es persona
   * jurídica (`recipientKind: 'natural_person'`); con una persona jurídica se
   * ignora. Queda en la auditoría de la donación como prueba del aviso.
   */
  acknowledgedNaturalPersonRecipient?: boolean;
}

/**
 * Sobre de webhook del PaymentPort que el gateway (fake en Ola 1) entrega para
 * confirmar/rechazar un recaudo. La API lo verifica y normaliza con
 * `PaymentPort.verifyAndNormalizeWebhook` antes de aplicarlo.
 */
export interface DonationWebhookInput {
  payload: unknown;
  signature: string;
}

/**
 * Certificado de donación real (RF14, F-3). Documento con validez tributaria de
 * una ESAL con RTE vigente: plantilla + hash SHA-256 del payload canónico +
 * código único verificable públicamente. Se emite automáticamente junto al
 * recibo (al aprobarse la donación), SOLO si la organización beneficiaria es
 * ESAL con RTE vigente en ese momento — si no lo es, sencillamente no existe
 * para esa donación (nunca un certificado marcado como "inválido").
 *
 * Inmutable: una vez emitido, el hash y el código nunca cambian (mismo
 * principio que `AdoptionContract.contentHash`).
 */
export interface DonationCertificate {
  id: string;
  organizationId: string;
  donationId: string;
  /** Código único verificable públicamente (formato `ADF-CERT-<año>-<secuencia>`). */
  code: string;
  organizationName: string;
  /** Siempre presente: solo se emite para organizaciones ESAL con RTE, que ya implica NIT. */
  organizationNit: string;
  /** Nombre del donante sellado en el certificado (fallback genérico si no dejó su nombre). */
  donorName: string;
  amount: number;
  currency: PaymentCurrency;
  issuedAt: string;
  contentHash: string;
  /**
   * ADR-PAG-003: fecha (UTC) en que el certificado quedó ANULADO porque el pago
   * se reembolsó, se contracargó o se canceló en la pasarela. `null`/ausente =
   * vigente. El documento sellado no cambia; solo deja de valer.
   */
  revokedAt?: string | null;
}

/**
 * Proyección PÚBLICA de verificación (misma forma hoy que `DonationCertificate`
 * menos los ids internos; tipo propio para que la superficie pública pueda
 * divergir sin romper la privada — mismo patrón que `OrganizationPublic` vs
 * `Organization`). Nunca expone `id`/`organizationId`/`donationId`.
 */
export interface DonationCertificateVerification {
  code: string;
  organizationName: string;
  organizationNit: string;
  donorName: string;
  amount: number;
  currency: PaymentCurrency;
  issuedAt: string;
  contentHash: string;
  /** Anulado por reembolso o contracargo (ver `DonationCertificate.revokedAt`). */
  revokedAt?: string | null;
}

/**
 * Proyección PÚBLICA de la donación de un donante INVITADO, alcanzada vía el
 * "magic link" enviado por correo al aprobarse su donación (requisito final
 * del cliente: tampoco obligar al invitado a crear cuenta para volver a
 * consultar su donación — mismo principio que el checkout de invitado).
 * Empaqueta en UNA respuesta lo que un donante AUTENTICADO ya obtiene con tres
 * llamadas (`GET /donations/mine` + `.../receipt` + `.../certificate`) — sin
 * inventar una forma nueva: reutiliza `Donation`/`DonationReceipt`/
 * `DonationCertificate` tal cual. `receipt`/`certificate` solo están
 * presentes cuando ya existen (donación aprobada; certificado solo si la org
 * es ESAL con RTE vigente). Nunca incluye el token de acceso.
 */
export interface GuestDonationAccess {
  donation: Donation;
  receipt?: DonationReceipt;
  certificate?: DonationCertificate;
}

/**
 * Proyección PÚBLICA y MÍNIMA para la pantalla de "gracias" post-checkout
 * (`GET /public/donations/status/:reference`), a la que la pasarela redirige
 * al donante de vuelta con nuestra propia referencia (== `collectionId`) en la
 * query string. Deliberadamente
 * acotada — mismo criterio de exposición que `DonationCertificateVerification`/
 * `GuestDonationAccess`: solo estado/monto/nombre de la organización, NUNCA la
 * identidad del donante ni ids internos.
 */
export interface DonationPublicStatus {
  status: DonationStatus;
  amountCharged: number;
  currency: PaymentCurrency;
  organizationName: string;
}

/**
 * PUBLIC availability of an organization to RECEIVE donations
 * (`GET /public/donations/organizations/:organizationId/availability`, no auth).
 * `canReceiveDonations` is `true` only when the organization can be charged
 * through the active payment driver (with no real gateway wired, only the
 * dev/test fake driver answers `true`). Deliberately a single boolean — a
 * connected account id is never exposed.
 */
export interface DonationOrganizationAvailability {
  organizationId: string;
  canReceiveDonations: boolean;
  /**
   * ADDITIVE: quién recibe el dinero cuando `canReceiveDonations` es `true`.
   * `natural_person` = rescatista u hogar de paso NO formalizado: el donante
   * debe ver el aviso y aceptarlo antes de pagar
   * (`CreateDonationInput.acknowledgedNaturalPersonRecipient`).
   */
  recipientKind?: DonationRecipientKind;
}

// ============================================================================
// Donaciones a rescatistas y hogares de paso NO formalizados (decisión del
// dueño, 2026-12-12; revierte la del 2026-11-07 solo para donaciones únicas).
// Todo el dinero del rescate pasa por AdoptaFácil para que quede auditable,
// pero con controles: aviso explícito al donante, comprobante simple (nunca
// certificado), cédula del responsable verificada por la plataforma y un tope
// mensual. Apadrinamientos, guardería en línea y tienda siguen siendo solo de
// personas jurídicas. Fundamento: docs/legal/estados-formales-y-funciones.md.
// ============================================================================

/** Quién recibe el dinero: una persona jurídica o la persona natural responsable. */
export type DonationRecipientKind = 'legal_entity' | 'natural_person';

/**
 * Tope de donaciones en línea APROBADAS por mes calendario (hora Colombia)
 * para una organización no formalizada, en pesos. También es la meta máxima
 * de una campaña que recibe donaciones de una organización no formalizada.
 * Control de riesgo (SARLAFT, uso indebido): por encima, que se formalice.
 * TODO(client): confirmar el valor con abogado y contador.
 */
export const INFORMAL_DONATIONS_MONTHLY_CAP_COP = 5_000_000;

// ============================================================================
// "Quiero donar": directorio público de organizaciones a las que donar
// (`GET /public/donations/directory`, sin sesión). Aditivo. El orden premia la
// diligencia: primero quien puede recibir donaciones ahora; dentro de eso, las
// más formalizadas (ESAL con RTE vigente → ESAL → Formalizada → En proceso →
// Informal) y, en cada nivel, las señales de diligencia que ya son públicas.
// ============================================================================

/**
 * Qué obtiene el donante al donarle a la organización, derivado SOLO de la
 * matriz de capacidades (`isCapabilityEnabled`), nunca escrito a mano:
 * - `tax_certificate`        — certificado con beneficio tributario (ESAL con RTE vigente).
 * - `accounting_certificate` — certificado como soporte contable, sin descuento (ESAL).
 * - `receipt`                — comprobante de donación, sin efecto tributario.
 */
export type DonorBenefit = 'tax_certificate' | 'accounting_certificate' | 'receipt';

/** Señales de diligencia públicas de una organización (cada una ya visible en su portal). */
export interface DonationDirectorySignals {
  /** Los documentos que exige su estado de formalización están aprobados y vigentes. */
  documentsUpToDate: boolean;
  /** Publicó un gasto en su libro público en los últimos 120 días. */
  publishesExpenses: boolean;
  /** Fecha (YYYY-MM-DD) del último gasto publicado en su libro público. */
  lastExpenseOn?: string;
  /** Promedio de reseñas aprobadas (1–5); ausente sin reseñas. */
  reviewAverage?: number;
  reviewCount: number;
  activeCampaigns: number;
}

/** Una organización del directorio de donación. */
export interface PublicDonationOrganization {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  city?: string;
  /** Estado de formalización reconocido por la plataforma. */
  formalizationState: FormalizationState;
  /** RTE vigente (solo puede ser `true` en ESAL con RTE). */
  rteVigente: boolean;
  donorBenefit: DonorBenefit;
  /** Sello "Verificada": RUT y Cámara de Comercio revisados por la plataforma. */
  verified: boolean;
  /** Puede cobrar una donación en línea ahora (misma regla que `availability`). */
  canReceiveDonations: boolean;
  /** ADDITIVE: quién recibe el dinero (ver `DonationOrganizationAvailability`). */
  recipientKind?: DonationRecipientKind;
  signals: DonationDirectorySignals;
}

/** `GET /public/donations/directory`: ya ordenado por diligencia. */
export interface PublicDonationDirectory {
  items: PublicDonationOrganization[];
}
