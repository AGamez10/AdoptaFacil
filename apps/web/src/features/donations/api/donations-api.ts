import type {
  CreateDonationInput,
  Donation,
  DonationCertificate,
  DonationOrganizationAvailability,
  DonationReceipt,
  DonationWithReceipt,
  GuestDonationAccess,
  PublicDonationDirectory,
} from '@adoptafacil/contracts';
import type { ApiClient } from '../../../shell/api';

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

/**
 * Typed wrappers over the shell {@link ApiClient} for M05 (T-050). Shapes come
 * straight from `@adoptafacil/contracts`; the client attaches the access token.
 */

/** A person creates a donation (authenticated). */
export function createDonation(client: ApiClient, input: CreateDonationInput): Promise<Donation> {
  return client.request<Donation>('/donations', { method: 'POST', json: input });
}

/** The beneficiary org's received donations with their receipts (org roles). */
export function listReceivedDonations(client: ApiClient): Promise<DonationWithReceipt[]> {
  return client.request<DonationWithReceipt[]>('/donations/received');
}

/** The donor's own donations (cross-tenant, by identity). */
export function listMyDonations(client: ApiClient): Promise<Donation[]> {
  return client.request<Donation[]>('/donations/mine');
}

/** The donor's receipt for THEIR OWN donation. */
export function getMyDonationReceipt(client: ApiClient, id: string): Promise<DonationReceipt> {
  return client.request<DonationReceipt>(`/donations/${id}/receipt`);
}

/**
 * GUEST donation access via the emailed "magic link" — PUBLIC, no session (the
 * token itself is the credential), same fetch convention as
 * `fetchPublicCertificateVerification` (features/certificates). Returns
 * `null` on a 404 (missing/expired/unknown token — never distinguished) so
 * the page can show one honest "not valid" state instead of a thrown error.
 */
export async function fetchGuestDonationAccess(token: string): Promise<GuestDonationAccess | null> {
  const response = await fetch(`${API_BASE}/public/donations/access/${encodeURIComponent(token)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('error');
  return (await response.json()) as GuestDonationAccess;
}

/**
 * Public: whether the organization can receive donations through the active
 * payment driver. No auth. Throws on a non-2xx so the caller can tell
 * "not connected" (`canReceiveDonations: false`) from "could not verify".
 */
export async function fetchOrganizationDonationAvailability(
  organizationId: string,
): Promise<DonationOrganizationAvailability> {
  const response = await fetch(
    `${API_BASE}/public/donations/organizations/${encodeURIComponent(organizationId)}/availability`,
  );
  if (!response.ok) {
    throw new Error(`No se pudo verificar la organización (${response.status}).`);
  }
  const body = (await response.json()) as Partial<DonationOrganizationAvailability> | null;
  const canReceiveDonations = body?.canReceiveDonations === true;
  const recipientKind =
    body?.recipientKind === 'natural_person' || body?.recipientKind === 'legal_entity'
      ? body.recipientKind
      : undefined;
  return canReceiveDonations && recipientKind
    ? { organizationId, canReceiveDonations, recipientKind }
    : { organizationId, canReceiveDonations };
}

/**
 * Fail-open variant for the portal's "Donar" buttons: only an EXPLICIT
 * `canReceiveDonations: false` reads as `unavailable`; any failure or odd body
 * is `unknown` (the donation page re-checks and decides). Never throws.
 */
export async function checkOrganizationDonationAvailability(
  organizationId: string,
): Promise<'available' | 'unavailable' | 'unknown'> {
  try {
    const response = await fetch(
      `${API_BASE}/public/donations/organizations/${encodeURIComponent(organizationId)}/availability`,
    );
    if (!response.ok) return 'unknown';
    const body = (await response.json()) as { canReceiveDonations?: unknown } | null;
    if (body?.canReceiveDonations === true) return 'available';
    if (body?.canReceiveDonations === false) return 'unavailable';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * The ORGANIZATION generates (or re-opens) the certificate of one of its approved
 * donations (management roles). Returns the SAME certificate if one already
 * exists; 422 when the org is not an ESAL con RTE vigente or the donation isn't
 * approved.
 */
export function generateDonationCertificate(
  client: ApiClient,
  donationId: string,
): Promise<DonationCertificate> {
  return client.request<DonationCertificate>(
    `/donations/${encodeURIComponent(donationId)}/certificate`,
    { method: 'POST' },
  );
}

/**
 * Public "Quiero donar" directory: organizations to donate to, already ordered
 * by the API to reward diligence. No auth. Throws on a non-2xx.
 */
export async function fetchDonationDirectory(
  signal?: AbortSignal,
): Promise<PublicDonationDirectory> {
  const response = await fetch(`${API_BASE}/public/donations/directory`, { signal });
  if (!response.ok) throw new Error('error');
  return (await response.json()) as PublicDonationDirectory;
}
