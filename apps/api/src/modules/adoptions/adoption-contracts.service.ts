import { randomUUID } from 'node:crypto';
import {
  Optional,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ADOPTION_CONTRACT_APPLICABLE_LAWS,
  CURRENT_ADOPTION_CONTRACT_TEMPLATE,
  DEFAULT_FOLLOW_UP_MONTHS,
  DEFAULT_FOLLOW_UP_PLAN,
  type AdoptionAnimalSnapshot,
  type AdoptionApplicant,
  type AdoptionQuestionnaire,
  type AdoptionContract,
  type AdoptionContractData,
  type AdoptionContractPayload,
  type AdoptionContractSigner,
  type AdoptionContractStatus,
  type GenerateAdoptionContractInput,
  type OrganizationLocation,
  type SignAdoptionContractInput,
  type SignaturePort,
  type TransitionAdoptionContractInput,
  type UpdateAdoptionContractDataInput,
} from '@adoptafacil/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContextService } from '../../core/tenant/tenant-context.service';
import { AuditService } from '../../core/audit/audit.service';
import { InboxService } from '../../core/notifications/inbox/inbox.service';
import { isUniqueConstraintViolation } from '../../core/errors/prisma-conflict.util';
import { STORAGE_PORT, type StoragePort } from '../../core/storage/storage.port';
import {
  SIGNATURE_ENCRYPTION_CONFIG,
  decryptSignature,
  encryptSignature,
  hashSignature,
  type SignatureEncryptionConfig,
} from '../../core/crypto/signature-crypto';
import type { RequestUser } from '../../core/auth/auth.types';
import { computeAge } from '../animals/animal-age';
import { LegalRepresentativeService } from '../org/legal-representative.service';
import { renderAdoptionContractPdf } from './adoption-contract-pdf';
import { checkContractTransition } from './adoption-contract-status';
import { computeContractHash } from './adoption-contract-hash';
import { SIGNATURE_PORT } from './signature/signature.port';
import { AdoptionContractCopyService } from './adoption-contract-copy.service';
import {
  assertContractDataComplete,
  mergeContractData,
  resolveMinimumSignerAge,
} from './adoption-contract-rules';
import { normalizeSignatureImage, SignatureImageError } from '../reports/signature-image';

/** Formatea `{ city, address }` de `OrganizationLocation` en una sola línea
 *  de domicilio — mismo criterio que `VolunteerCertificatesService.getOrgCity`
 *  (best-effort: ausente si no hay nada que mostrar). */
function formatOrgAddress(location: OrganizationLocation | null | undefined): string | undefined {
  const parts = [location?.address, location?.city].filter((p): p is string => Boolean(p?.trim()));
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/** Row crudo de `adopter_profile_for_contract(...)` (snake_case, función SQL). */
interface AdopterProfileRow {
  document_id: string | null;
  address: string | null;
}

/** Row shape returned by the SECURITY DEFINER contract functions (snake_case). */
interface ContractRow {
  id: string;
  organization_id: string;
  request_id: string;
  animal_id: string;
  version: number;
  status: string;
  signers: AdoptionContractSigner[];
  payload: AdoptionContractPayload;
  content_hash: string | null;
  created_at: Date;
  updated_at: Date;
  signed_at: Date | null;
}

type ContractModel = Prisma.AdoptionContractGetPayload<Record<string, never>>;

@Injectable()
export class AdoptionContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContextService,
    private readonly audit: AuditService,
    @Inject(SIGNATURE_PORT) private readonly signature: SignaturePort,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(SIGNATURE_ENCRYPTION_CONFIG)
    private readonly signatureConfig: SignatureEncryptionConfig,
    private readonly legalRepresentatives: LegalRepresentativeService,
    @Inject(forwardRef(() => AdoptionContractCopyService))
    private readonly copies: AdoptionContractCopyService,
    @Optional() private readonly inbox?: InboxService,
  ) {}

  private requireOrgId(): string {
    const organizationId = this.tenant.getOrganizationId();
    if (!organizationId) {
      throw new ForbiddenException('Missing tenant context');
    }
    return organizationId;
  }

  /**
   * Generate the contract for an APPROVED request (§M04, RF11). Org-gated at the
   * controller (Owner/Administrator/Operator). Builds the dynamic signer list
   * (org representative = the actor + adopter = the request's applicant, plus any
   * extra signers), starts it in `draft`, materializes T-028a's `contractRef`
   * seam, and AUDITS the generation (UTC, no PII).
   */
  async generate(
    actor: RequestUser,
    input: GenerateAdoptionContractInput,
  ): Promise<AdoptionContract> {
    const organizationId = this.requireOrgId();
    const created = await this.prisma.withOrgContext(organizationId, async (tx) => {
      const req = await tx.adoptionRequest.findUnique({ where: { id: input.requestId } });
      if (!req || req.organizationId !== organizationId) {
        throw new NotFoundException('Solicitud de adopción no encontrada.');
      }
      if (req.status !== 'approved') {
        throw new ConflictException('La solicitud debe estar aprobada para generar el contrato.');
      }
      const existing = await tx.adoptionContract.findFirst({
        where: { requestId: input.requestId },
      });
      if (existing) {
        throw new ConflictException('Ya existe un contrato para esta solicitud.');
      }

      const applicant = req.applicant as unknown as AdoptionApplicant;
      // La solicitud ya preguntó el tipo de documento: el contrato lo toma de
      // ahí y no lo vuelve a pedir (solo eso; las demás respuestas son para
      // evaluar y no entran al contrato).
      const questionnaire = req.questionnaire as unknown as Pick<
        AdoptionQuestionnaire,
        'documentType'
      > | null;
      let animal = req.animalSnapshot as unknown as AdoptionAnimalSnapshot;

      // P0-2: the organization's part is signed by ITS registered legal
      // representative (or, for an informal group, its registered responsible
      // person), who must approve this specific contract from their own
      // account. Whoever generates the draft never signs in their name.
      const representativeSigner = await this.legalRepresentatives.getCurrentSignerForOrg(
        organizationId,
        'legal_representative',
      );
      if (!representativeSigner) {
        throw new ConflictException(
          'Antes de generar contratos registra quién firma por la organización ' +
            '(Organización → Representante legal).',
        );
      }
      const representativeUser = await tx.user.findUnique({
        where: { id: representativeSigner.memberId },
        select: { email: true },
      });

      // Auto-rellena `data` con lo que el sistema YA tiene (NIT/domicilio de
      // la organización, raza/sexo/edad del animal, cédula/domicilio del
      // adoptante) — leído FRESCO al generar (no un snapshot viejo), para
      // que la plantilla legal refleje el estado actual. `weightKg`/
      // `healthStatusAtDelivery` quedan sin llenar: no existen en ningún
      // otro lugar del sistema, la organización los diligencia después
      // (`updateData`, mientras el contrato siga en `draft`).
      const [organization, profile, animalRow, adopterProfileRows, adopterAccount] =
        await Promise.all([
          tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
          tx.organizationProfile.findUnique({ where: { organizationId } }),
          tx.animal.findUnique({ where: { id: req.animalId }, include: { breed: true } }),
          this.prisma.$queryRaw<AdopterProfileRow[]>(
            Prisma.sql`SELECT * FROM adopter_profile_for_contract(${req.applicantUserId}::uuid)`,
          ),
          // Auditoría run-4 F2: el correo del firmante adoptante es el de su cuenta.
          tx.$queryRaw<Array<{ user_id: string; email: string }>>(
            Prisma.sql`SELECT user_id, email FROM adoption_applicant_account_emails(${organizationId}::uuid)
                     WHERE user_id = ${req.applicantUserId}::uuid`,
          ),
        ]);
      // P0-3: el contrato identifica al animal REAL de la organización, nunca
      // un snapshot que haya mandado el cliente.
      if (!animalRow || animalRow.organizationId !== organizationId || !animalRow.isActive) {
        throw new ConflictException(
          'No se puede generar el contrato: el animal de esta solicitud ya no existe en tu organización.',
        );
      }
      animal = {
        ...animal,
        animalId: animalRow.id,
        name: animalRow.name,
        species: animalRow.species as AdoptionAnimalSnapshot['species'],
      };
      const location = profile?.location as OrganizationLocation | null | undefined;
      const computedAge = animalRow
        ? computeAge(animalRow.birthDate, animalRow.approximateAgeMonths, new Date())
        : undefined;
      const adopterProfile = adopterProfileRows[0];

      const data: AdoptionContractData = {
        organizationName: profile?.legalName?.trim() || organization?.name || undefined,
        organizationFormalization: ['formalizada', 'esal', 'esal_rte'].includes(
          profile?.formalizationState ?? 'informal',
        )
          ? 'formal'
          : 'informal',
        organizationNit: profile?.nit ?? undefined,
        organizationAddress: formatOrgAddress(location),
        animalBreed: animalRow?.breed?.name ?? animalRow?.customBreed ?? undefined,
        animalSex: animalRow?.sex,
        animalAgeYears: computedAge?.years,
        adopterDocumentType: questionnaire?.documentType,
        adopterDocumentNumber: adopterProfile?.document_id ?? undefined,
        adopterAddress: adopterProfile?.address ?? undefined,
        followUpMonths: DEFAULT_FOLLOW_UP_MONTHS,
        followUpPlan: DEFAULT_FOLLOW_UP_PLAN,
        minimumSignerAge: resolveMinimumSignerAge(organizationId, process.env),
        signatureCity: location?.city,
      };

      const signers: AdoptionContractSigner[] = [
        {
          id: randomUUID(),
          role: 'organization_representative',
          // The registered representative: only they can approve and sign
          // this contract (`sign()` checks it again against the CURRENT one).
          fullName: representativeSigner.fullName,
          email: representativeUser?.email ?? actor.email,
          userId: representativeSigner.memberId,
        },
        {
          id: randomUUID(),
          role: 'adopter',
          fullName: applicant.fullName,
          email: adopterAccount[0]?.email ?? applicant.email,
          userId: req.applicantUserId,
        },
        ...(input.additionalSigners ?? []).map((s) => ({
          id: randomUUID(),
          role: s.role,
          fullName: s.fullName,
          email: s.email,
          userId: s.userId,
        })),
      ];

      const payload: AdoptionContractPayload = {
        requestId: input.requestId,
        organizationId,
        animalId: req.animalId,
        animal,
        applicant,
        applicableLaws: ADOPTION_CONTRACT_APPLICABLE_LAWS,
        terms: input.terms?.trim() ?? '',
        data,
        templateVersion: CURRENT_ADOPTION_CONTRACT_TEMPLATE,
      };

      // TOCTOU: dos requests concurrentes para el mismo `requestId` pueden pasar
      // ambas el `findFirst` de arriba y llegar aquí — la segunda dispara la
      // constraint única `@@unique([requestId, version])` (P2002), que se
      // traduce al mismo 409 controlado en vez de un 500 crudo.
      let row;
      try {
        row = await tx.adoptionContract.create({
          data: {
            organizationId,
            requestId: input.requestId,
            animalId: req.animalId,
            version: 1,
            status: 'draft',
            signers: signers as unknown as Prisma.InputJsonValue,
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });
      } catch (error) {
        if (isUniqueConstraintViolation(error)) {
          throw new ConflictException('Ya existe un contrato para esta solicitud.');
        }
        throw error;
      }

      // Materialize the T-028a seam: the request now points at its contract.
      await tx.adoptionRequest.update({
        where: { id: input.requestId },
        data: { contractRef: row.id },
      });

      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: actor.id,
        action: 'adoption.contract.generated',
        entityType: 'adoption_contract',
        entityId: row.id,
        metadata: { requestId: input.requestId, signerCount: signers.length },
      });

      return row;
    });

    await this.notifyContract(this.noticeView(created), 'prepared');
    return this.fromModel(created);
  }

  /**
   * Avisos de campana del contrato (punto 9/14): el adoptante sabe cuándo tiene
   * un contrato por firmar y cuándo quedó sellado; la organización, cuándo el
   * adoptante firmó. Best-effort: nunca rompe la acción que lo origina.
   */
  private async notifyContract(
    contract: {
      id: string;
      organizationId: string;
      requestId: string;
      signers: AdoptionContractSigner[];
      animalName: string;
    },
    event: 'prepared' | 'ready_to_sign' | 'party_signed' | 'sealed' | 'cancelled',
    signerName?: string,
  ): Promise<void> {
    if (!this.inbox) return;
    const animal = contract.animalName || 'tu peludo';
    const toSign = `/adopciones/contratos/${contract.id}`;
    const parties = contract.signers.filter(
      (s) => s.role !== 'organization_representative' && s.userId,
    );
    const forParties = async (
      notice: (s: AdoptionContractSigner) => Parameters<InboxService['toUser']>[1] | null,
    ): Promise<void> => {
      for (const party of parties) {
        const n = notice(party);
        if (n && party.userId) await this.inbox?.toUser(party.userId, n);
      }
    };
    switch (event) {
      case 'prepared':
        await forParties(() => ({
          kind: 'adoptions.contract_prepared',
          tone: 'info',
          title: `La organización está preparando tu contrato para adoptar a ${animal}`,
          body: 'Primero lo firma la organización. Te avisaremos apenas esté listo para tu firma.',
          href: `/mis-solicitudes?foco=${contract.requestId}`,
          dedupeKey: `adoption_contract_prepared:${contract.id}`,
        }));
        return;
      case 'ready_to_sign':
        await forParties((s) =>
          s.signedAt
            ? null
            : {
                kind: 'adoptions.contract_ready',
                tone: 'success',
                title: `Tu contrato para adoptar a ${animal} está listo para firmar`,
                body: 'Revísalo con calma y firma tu parte. Cuando todas las partes firmen, te enviamos una copia a tu correo.',
                href: toSign,
                dedupeKey: `adoption_contract_ready:${contract.id}:${s.id}`,
              },
        );
        return;
      case 'party_signed':
        await this.inbox.toOrgStaff(contract.organizationId, {
          kind: 'adoptions.contract_party_signed',
          tone: 'info',
          title: `${signerName?.split(/\s+/)[0] || 'El adoptante'} firmó el contrato de ${animal}`,
          body: 'Falta la firma de otra parte para sellarlo.',
          href: toSign,
        });
        return;
      case 'sealed':
        await forParties(() => ({
          kind: 'adoptions.contract_signed',
          tone: 'kudos',
          title: `¡Contrato firmado! ${animal} ya casi está en casa`,
          body: 'Próximos pasos: 1) te llegará una copia del contrato a tu correo; 2) la organización coordinará contigo la entrega y te dará un código para recibir a tu peludo; 3) después habrá seguimientos para acompañarte.',
          href: toSign,
          dedupeKey: `adoption_contract_signed:${contract.id}`,
        }));
        await this.inbox.toOrgStaff(contract.organizationId, {
          kind: 'adoptions.contract_signed',
          tone: 'success',
          title: `Contrato de ${animal} firmado por todas las partes`,
          body: 'Próximo paso: coordina la entrega con el adoptante y programa los seguimientos.',
          href: `/adopciones?foco=${contract.requestId}`,
          dedupeKey: `adoption_contract_signed:${contract.id}`,
        });
        return;
      case 'cancelled':
        await forParties(() => ({
          kind: 'adoptions.contract_cancelled',
          tone: 'info',
          title: `Se anuló el contrato para adoptar a ${animal}`,
          body: 'La organización anuló este contrato. Si tienes dudas, escríbele desde tu solicitud.',
          href: `/mis-solicitudes?foco=${contract.requestId}`,
          dedupeKey: `adoption_contract_cancelled:${contract.id}`,
        }));
        return;
    }
  }

  /** Datos mínimos de un contrato (fila de Prisma o de SQL) para sus avisos. */
  private noticeView(row: {
    id: string;
    organizationId?: string;
    organization_id?: string;
    requestId?: string;
    request_id?: string;
    signers: unknown;
    payload: unknown;
  }) {
    const payload = row.payload as { animal?: { name?: string } } | null;
    return {
      id: row.id,
      organizationId: (row.organizationId ?? row.organization_id) as string,
      requestId: (row.requestId ?? row.request_id) as string,
      signers: (row.signers as AdoptionContractSigner[]) ?? [],
      animalName: payload?.animal?.name ?? '',
    };
  }

  /** The contract of a given request, for the OWNING org (RLS-scoped). */
  async getForOrg(requestId: string): Promise<AdoptionContract> {
    const organizationId = this.requireOrgId();
    const row = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.adoptionContract.findFirst({ where: { requestId } }),
    );
    if (!row) {
      throw new NotFoundException('Contrato no encontrado.');
    }
    return this.fromModel(row);
  }

  /**
   * The contract by its OWN id, for the OWNING org (any MANAGE_ROLES member,
   * RLS-scoped) — unlike `getForSigner`, this does NOT require the caller to
   * be personally listed as a signer, so any manager at the org (not just
   * whoever happened to click "Generar contrato") can open the contract
   * detail page.
   */
  async getForOrgById(contractId: string): Promise<AdoptionContract> {
    return this.fromModel(await this.loadForOrg(contractId));
  }

  /** Tenant-scoped row fetch shared by every "any org manager" read (contract,
   *  PDF, signature image) — the ONE place that checks `organizationId`. */
  private async loadForOrg(contractId: string): Promise<ContractModel> {
    const organizationId = this.requireOrgId();
    const row = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.adoptionContract.findUnique({ where: { id: contractId } }),
    );
    if (!row || row.organizationId !== organizationId) {
      throw new NotFoundException('Contrato no encontrado.');
    }
    return row;
  }

  /**
   * A contract visible to a legitimate SIGNER (org representative or the adopter),
   * resolved cross-tenant via the SECURITY DEFINER function so the adopter (a
   * Person in another tenant) can fetch the contract they must sign.
   */
  async getForSigner(actor: RequestUser, contractId: string): Promise<AdoptionContract> {
    const row = await this.loadForSigner(contractId, actor.id);
    if (!row) {
      throw new NotFoundException('Contrato no encontrado o no eres firmante.');
    }
    return this.fromRow(row);
  }

  /**
   * Move the contract through the org-managed transitions (draft →
   * pending_signatures, or cancel). Org-gated at the controller. A `signed`
   * contract is terminal/immutable → 409.
   *
   * Nuevo requerimiento: "diligenciar los datos, firmar de representante y
   * LUEGO enviarlo a firma del adoptante" — enviar a firmas (`pending_signatures`)
   * ahora REQUIERE que el representante de la organización ya haya firmado
   * (ver `sign()`); de lo contrario el adoptante podría llegar a firmar antes
   * que la organización, invirtiendo el orden pedido.
   */
  async transition(
    actor: RequestUser,
    contractId: string,
    input: TransitionAdoptionContractInput,
  ): Promise<AdoptionContract> {
    const organizationId = this.requireOrgId();
    const updated = await this.prisma.withOrgContext(organizationId, async (tx) => {
      const current = await tx.adoptionContract.findUnique({ where: { id: contractId } });
      if (!current || current.organizationId !== organizationId) {
        throw new NotFoundException('Contrato no encontrado.');
      }
      const check = checkContractTransition(
        current.status as AdoptionContractStatus,
        input.targetStatus,
      );
      if (!check.allowed) {
        throw new ConflictException(check.error);
      }
      if (input.targetStatus === 'pending_signatures') {
        const currentSigners = current.signers as unknown as AdoptionContractSigner[];
        const representative = currentSigners.find((s) => s.role === 'organization_representative');
        if (!representative?.signedAt) {
          throw new ConflictException(
            'El representante de la organización debe firmar el contrato antes de enviarlo a firmas.',
          );
        }
        assertContractDataComplete((current.payload as unknown as AdoptionContractPayload).data);
      }
      const next = await tx.adoptionContract.update({
        where: { id: contractId },
        data: { status: input.targetStatus },
      });
      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: actor.id,
        action: 'adoption.contract.transitioned',
        entityType: 'adoption_contract',
        entityId: contractId,
        metadata: {
          from: current.status,
          to: input.targetStatus,
          reason: input.reason?.trim() || null,
        },
      });
      return next;
    });
    if (input.targetStatus === 'pending_signatures') {
      await this.notifyContract(this.noticeView(updated), 'ready_to_sign');
    } else if (input.targetStatus === 'cancelled') {
      await this.notifyContract(this.noticeView(updated), 'cancelled');
    }
    return this.fromModel(updated);
  }

  /**
   * `PATCH /adoptions/contracts/:id/data` — edita cualquier subconjunto de
   * `AdoptionContractData` (peso, estado de salud, o corregir cualquier otro
   * campo auto-rellenado al generar). Solo permitido mientras el contrato
   * sigue en `draft` Y nadie ha firmado todavía — una vez el representante
   * firma, el contenido que atestiguó queda congelado (aunque el ESTADO del
   * contrato siga en `draft` hasta que se envíe a firmas).
   */
  async updateData(
    actor: RequestUser,
    contractId: string,
    input: UpdateAdoptionContractDataInput,
  ): Promise<AdoptionContract> {
    const organizationId = this.requireOrgId();
    const updated = await this.prisma.withOrgContext(organizationId, async (tx) => {
      const current = await tx.adoptionContract.findUnique({ where: { id: contractId } });
      if (!current || current.organizationId !== organizationId) {
        throw new NotFoundException('Contrato no encontrado.');
      }
      if (current.status !== 'draft') {
        throw new ConflictException('Solo se puede editar un contrato en borrador.');
      }
      const currentSigners = current.signers as unknown as AdoptionContractSigner[];
      if (currentSigners.some((s) => s.signedAt)) {
        throw new ConflictException(
          'El contrato ya tiene firmas registradas y su contenido quedó congelado.',
        );
      }

      const currentPayload = current.payload as unknown as AdoptionContractPayload;
      const nextPayload: AdoptionContractPayload = {
        ...currentPayload,
        data: mergeContractData(currentPayload.data, input),
      };

      const next = await tx.adoptionContract.update({
        where: { id: contractId },
        data: { payload: nextPayload as unknown as Prisma.InputJsonValue },
      });
      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: actor.id,
        action: 'adoption.contract.data_updated',
        entityType: 'adoption_contract',
        entityId: contractId,
        // Solo los NOMBRES de los campos editados — nunca sus valores (Ley 1581).
        metadata: { fields: Object.keys(input) },
      });
      return next;
    });
    return this.fromModel(updated);
  }

  /**
   * Sign one party's part (§M04, RF11). When ALL signers have signed, the
   * canonical payload hash is computed and the contract is SEALED (`signed`,
   * immutable). Each signature and the sealing are AUDITED in UTC (no PII).
   *
   * Dos caminos de firma, según el rol (nuevo requerimiento):
   *   - `organization_representative`: firma EN `draft` (antes de enviar a
   *     firmas), SIN imagen propia — reutiliza en vivo la firma YA registrada
   *     del representante legal vigente (`LegalRepresentativeService`,
   *     requerimiento #16); bloquea con un mensaje claro si la organización
   *     nunca registró uno. Solo reemplaza el `fullName` placeholder del
   *     firmante; la imagen se re-lee al generar el PDF (no se duplica aquí).
   *   - `adopter`/`witness`: firma SOLO en `pending_signatures` (una vez
   *     enviado), y DEBE dibujar/subir una imagen (`signatureBase64`) — se
   *     cifra (AES-256-GCM) y se guarda vía `StoragePort`, igual que
   *     `LegalRepresentativeService.register`. Rechazado con 409 si el
   *     representante todavía no ha firmado (orden reforzado en backend).
   */
  async sign(
    actor: RequestUser,
    contractId: string,
    input: SignAdoptionContractInput,
  ): Promise<AdoptionContract> {
    // The current legal representative can approve a draft even if it was
    // generated while someone else held the role (they are then not yet listed
    // as its signer): the contract is loaded through their own organization.
    const row =
      (await this.loadForSigner(contractId, actor.id)) ??
      (await this.loadDraftForCurrentRepresentative(contractId, actor));
    if (!row) {
      throw new NotFoundException('Contrato no encontrado o no eres firmante.');
    }
    if (row.status === 'signed') {
      throw new ConflictException('El contrato ya está firmado (inmutable).');
    }
    if (row.status !== 'draft' && row.status !== 'pending_signatures') {
      throw new ConflictException(
        `El contrato no está disponible para firma (estado: ${row.status}).`,
      );
    }

    const signers = row.signers;
    const signer = signers.find((s) => s.id === input.signerId);
    if (!signer) {
      throw new NotFoundException('Firmante no encontrado en el contrato.');
    }
    if (signer.role !== 'organization_representative' && signer.userId !== actor.id) {
      throw new ForbiddenException('No puedes firmar por otra persona.');
    }
    if (signer.signedAt) {
      throw new ConflictException('Esa parte ya fue firmada.');
    }
    // Nadie firma un contrato con espacios en blanco: ni la organización ni
    // el adoptante (los datos se congelan con la primera firma).
    assertContractDataComplete(row.payload.data);

    let fullNameOverride: string | undefined;
    let userIdOverride: string | undefined;
    let signatureFileRef: string | undefined;
    let signatureHash: string | undefined;
    let emailOverride: string | undefined;

    if (signer.role === 'organization_representative') {
      const repSigner = await this.legalRepresentatives.getCurrentSignerForOrg(
        row.organization_id,
        'legal_representative',
      );
      if (!repSigner) {
        throw new BadRequestException(
          'Debes registrar un representante legal de la organización antes de firmar ' +
            'contratos de adopción (Organización → Representante legal).',
        );
      }
      // P0-2: only the registered representative approves THIS contract with
      // their own session; nobody else can stamp their signature.
      if (repSigner.memberId !== actor.id) {
        throw new ForbiddenException(
          `Este contrato lo aprueba y firma ${repSigner.fullName}, quien firma por la ` +
            'organización, desde su propia cuenta.',
        );
      }
      fullNameOverride = repSigner.fullName;
      userIdOverride = actor.id;
      emailOverride = actor.email;
      if (signer.userId !== actor.id) {
        // The draft was generated under a previous representative: it now
        // names the current one before they sign it (still a draft, unsigned).
        const reassigned = signers.map((s) =>
          // Run-final M6: also the e-mail, or the sealed copy would go to the
          // previous representative (who may no longer be in the organization).
          s.id === signer.id
            ? { ...s, userId: actor.id, fullName: repSigner.fullName, email: actor.email }
            : s,
        );
        await this.prisma.withOrgContext(row.organization_id, (tx) =>
          tx.adoptionContract.updateMany({
            where: { id: contractId, status: 'draft' },
            data: { signers: reassigned as unknown as Prisma.InputJsonValue },
          }),
        );
      }
      // Se congela QUÉ firma registrada usó el representante: si la
      // organización cambia de representante legal después, el contrato
      // sellado sigue mostrando la firma de quien realmente firmó (antes se
      // releía siempre la del representante VIGENTE).
      signatureFileRef = repSigner.signatureFileRef;
      signatureHash = repSigner.signatureHash;
    } else {
      if (row.status !== 'pending_signatures') {
        throw new ConflictException('El contrato aún no fue enviado a firmas.');
      }
      const representative = signers.find((s) => s.role === 'organization_representative');
      if (!representative?.signedAt) {
        throw new ConflictException('El representante de la organización debe firmar primero.');
      }
      if (!input.signatureBase64) {
        throw new BadRequestException('Debes dibujar o subir tu firma para firmar el contrato.');
      }
      // Same normalization as every other signature: real PNG/JPG, decodable,
      // re-encoded to PNG (no metadata), so the PDF always shows what was signed.
      let plaintext: Buffer;
      try {
        plaintext = await normalizeSignatureImage(
          Buffer.from(input.signatureBase64, 'base64'),
          'drawn',
        );
      } catch (error) {
        if (error instanceof SignatureImageError) {
          throw new BadRequestException(`${error.message} Usa una imagen PNG o JPG.`);
        }
        throw error;
      }
      signatureHash = hashSignature(plaintext);
      const encrypted = encryptSignature(plaintext, this.signatureConfig.signatureEncryptionKey);
      const stored = await this.storage.createUploadTarget({
        organizationId: row.organization_id,
        filename: 'adopter-signature.enc',
        visibility: 'private',
      });
      await this.storage.saveObject(stored.key, encrypted, 'application/octet-stream');
      signatureFileRef = stored.key;
    }

    const documentHash = computeContractHash(row.payload);
    const result = await this.signature.sign({
      contractId,
      signerId: signer.id,
      signerRole: signer.role,
      documentHash,
    });

    const nextSigners: AdoptionContractSigner[] = signers.map((s) =>
      s.id === signer.id
        ? {
            ...s,
            fullName: fullNameOverride ?? s.fullName,
            userId: userIdOverride ?? s.userId,
            email: emailOverride ?? s.email,
            signedAt: result.signedAt,
            signatureId: result.signatureId,
            signatureFileRef: signatureFileRef ?? s.signatureFileRef,
            signatureHash: signatureHash ?? s.signatureHash,
          }
        : s,
    );
    const allSigned = nextSigners.every((s) => Boolean(s.signedAt));
    const contentHash = allSigned ? documentHash : null;

    const updatedRows = await this.prisma.$queryRaw<ContractRow[]>(Prisma.sql`
      SELECT * FROM adoption_contract_apply_signatures(
        ${contractId}::uuid,
        ${actor.id}::uuid,
        ${JSON.stringify(nextSigners)}::jsonb,
        ${allSigned},
        ${contentHash}
      )
    `);
    const updated = updatedRows[0];
    if (!updated) {
      // Otra firma entró mientras tanto (run-final B14): no se pisa; se reintenta.
      if (signatureFileRef && signatureFileRef !== signer.signatureFileRef && !userIdOverride) {
        await this.storage.deleteObject?.(signatureFileRef).catch(() => undefined);
      }
      throw new ConflictException(
        'No se pudo registrar la firma porque el contrato cambió mientras firmabas. Intenta de nuevo.',
      );
    }

    const organizationId = row.organization_id;
    await this.audit.record({
      organizationId,
      actorUserId: actor.id,
      action: 'adoption.contract.signed',
      entityType: 'adoption_contract',
      entityId: contractId,
      metadata: { signerId: signer.id, role: signer.role, provider: result.provider },
    });
    if (updated.status === 'signed') {
      await this.audit.record({
        organizationId,
        actorUserId: actor.id,
        action: 'adoption.contract.sealed',
        entityType: 'adoption_contract',
        entityId: contractId,
        metadata: { contentHash },
      });
      // Copia del contrato firmado al correo de cada parte. Solo la llamada
      // que efectivamente selló el contrato llega aquí (la función SQL ya no
      // actualiza un contrato `signed`), y el envío es idempotente por
      // firmante — ver AdoptionContractCopyService.
      await this.copies.schedule(organizationId, contractId);
      await this.notifyContract(this.noticeView(updated), 'sealed');
    } else if (signer.role !== 'organization_representative') {
      await this.notifyContract(this.noticeView(updated), 'party_signed', signer.fullName);
    }

    return this.fromRow(updated);
  }

  /**
   * Renders the contract as an actual PDF document (same request the client
   * made for M08's certificate/M03's carnet: "debe ser realmente un
   * documento de verdad") — texto legal fijo + datos del payload, con las
   * firmas que ya existan (líneas en blanco para las que faltan). Accesible
   * para cualquier firmante legítimo, en CUALQUIER estado — así la
   * organización puede previsualizar el borrador antes de enviarlo a firmas.
   */
  async generatePdf(actor: RequestUser, contractId: string): Promise<Buffer> {
    const row = await this.loadForSigner(contractId, actor.id);
    if (!row) {
      throw new NotFoundException('Contrato no encontrado o no eres firmante.');
    }
    return this.renderPdfFor(row.organization_id, {
      id: row.id,
      status: row.status as AdoptionContractStatus,
      payload: row.payload,
      signers: row.signers,
      contentHash: row.content_hash ?? undefined,
    });
  }

  /** Same as {@link generatePdf}, for ANY org manager (not just a listed
   *  signer) — mirrors {@link getForOrgById} vs {@link getForSigner}. */
  async generatePdfForOrg(contractId: string): Promise<Buffer> {
    const row = await this.loadForOrg(contractId);
    return this.renderPdfFor(row.organizationId, {
      id: row.id,
      status: row.status as AdoptionContractStatus,
      payload: row.payload as unknown as AdoptionContractPayload,
      signers: row.signers as unknown as AdoptionContractSigner[],
      contentHash: row.contentHash ?? undefined,
    });
  }

  /** PDF de un contrato ya cargado (por la organización, un firmante o el
   *  envío de copias) — firmas de TODOS los firmantes, no solo dos. */
  async renderPdfFor(
    _organizationId: string,
    contract: {
      id: string;
      status: AdoptionContractStatus;
      payload: AdoptionContractPayload;
      signers: AdoptionContractSigner[];
      contentHash?: string;
    },
  ): Promise<Buffer> {
    const images = await Promise.all(
      contract.signers.map(async (s) => {
        const bytes = await this.resolveSignatureImage(contract.signers, s.id);
        return [s.id, bytes] as const;
      }),
    );
    return renderAdoptionContractPdf({
      payload: contract.payload,
      signers: contract.signers,
      signatureImages: Object.fromEntries(images),
      contractId: contract.id,
      status: contract.status,
      contentHash: contract.contentHash,
    });
  }

  /**
   * The decrypted signature IMAGE of one signer (nuevo requerimiento: "debe
   * mostrar la firma digital o imagen" — la vista en pantalla solo mostraba
   * el nombre). `null` when that signer hasn't signed yet, or the image
   * can't be read for any reason (never blocks viewing the rest of the
   * contract over a broken image).
   */
  async getSignatureImage(
    actor: RequestUser,
    contractId: string,
    signerId: string,
  ): Promise<Buffer | null> {
    const row = await this.loadForSigner(contractId, actor.id);
    if (!row) {
      throw new NotFoundException('Contrato no encontrado o no eres firmante.');
    }
    return this.resolveSignatureImage(row.signers, signerId);
  }

  /** Same as {@link getSignatureImage}, for ANY org manager. */
  async getSignatureImageForOrg(contractId: string, signerId: string): Promise<Buffer | null> {
    const row = await this.loadForOrg(contractId);
    const signers = row.signers as unknown as AdoptionContractSigner[];
    return this.resolveSignatureImage(signers, signerId);
  }

  /** Every signer (representative included) reads+decrypts the encrypted
   *  file frozen in THEIR signer entry when they signed (`StoragePort`,
   *  AES-256-GCM); a later change of representative never alters it. */
  private async resolveSignatureImage(
    signers: AdoptionContractSigner[],
    signerId: string,
  ): Promise<Buffer | null> {
    const signer = signers.find((s) => s.id === signerId);
    if (!signer?.signedAt) {
      return null;
    }
    // Only the signature frozen when THAT person signed is ever drawn: never
    // the current representative's in place of whoever actually signed.
    if (!signer.signatureFileRef) {
      return null;
    }
    const stored = await this.storage.readObject(signer.signatureFileRef);
    if (!stored) {
      return null;
    }
    try {
      return decryptSignature(stored.data, this.signatureConfig.signatureEncryptionKey);
    } catch {
      return null;
    }
  }

  /** Load a contract for a signer via the SECURITY DEFINER function (cross-tenant). */
  /**
   * A DRAFT of the actor's own organization whose representative part is still
   * unsigned — so the CURRENT legal representative can approve it even when it
   * was generated under a previous one. Any other case returns `null`.
   */
  private async loadDraftForCurrentRepresentative(
    contractId: string,
    actor: RequestUser,
  ): Promise<ContractRow | null> {
    const organizationId = actor.organizationId;
    if (!organizationId) return null;
    const model = await this.prisma.withOrgContext(organizationId, (tx) =>
      tx.adoptionContract.findUnique({ where: { id: contractId } }),
    );
    if (!model || model.organizationId !== organizationId || model.status !== 'draft') {
      return null;
    }
    const signers = model.signers as unknown as AdoptionContractSigner[];
    const rep = signers.find((s) => s.role === 'organization_representative');
    if (!rep || rep.signedAt) return null;
    return {
      id: model.id,
      organization_id: model.organizationId,
      request_id: model.requestId,
      animal_id: model.animalId,
      version: model.version,
      status: model.status,
      signers,
      payload: model.payload as unknown as AdoptionContractPayload,
      content_hash: model.contentHash,
      created_at: model.createdAt,
      updated_at: model.updatedAt,
      signed_at: model.signedAt,
    } as ContractRow;
  }

  private async loadForSigner(contractId: string, userId: string): Promise<ContractRow | null> {
    const rows = await this.prisma.$queryRaw<ContractRow[]>(Prisma.sql`
      SELECT * FROM adoption_contract_for_signer(${contractId}::uuid, ${userId}::uuid)
    `);
    return rows[0] ?? null;
  }

  private fromRow(row: ContractRow): AdoptionContract {
    return {
      id: row.id,
      organizationId: row.organization_id,
      requestId: row.request_id,
      animalId: row.animal_id,
      version: row.version,
      status: row.status as AdoptionContractStatus,
      signers: row.signers,
      payload: row.payload,
      contentHash: row.content_hash ?? undefined,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      signedAt: row.signed_at ? row.signed_at.toISOString() : undefined,
    };
  }

  private fromModel(row: ContractModel): AdoptionContract {
    return {
      id: row.id,
      organizationId: row.organizationId,
      requestId: row.requestId,
      animalId: row.animalId,
      version: row.version,
      status: row.status as AdoptionContractStatus,
      signers: row.signers as unknown as AdoptionContractSigner[],
      payload: row.payload as unknown as AdoptionContractPayload,
      contentHash: row.contentHash ?? undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      signedAt: row.signedAt ? row.signedAt.toISOString() : undefined,
    };
  }
}
