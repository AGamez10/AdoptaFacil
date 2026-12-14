import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Prisma, type LostFoundReport as LostFoundReportRow } from '@prisma/client';
import {
  Role,
  type CreateLostFoundReportInput,
  type FlagLostFoundReportInput,
  type LostFoundContact,
  type LostFoundFlagReason,
  type LostFoundKind,
  type LostFoundModerationItem,
  type LostFoundOwnerAction,
  type LostFoundPhotoUpload,
  type LostFoundPublisher,
  type LostFoundReport,
  type LostFoundReportPublic,
  type LostFoundReportsPage,
  type LostFoundStatus,
  type ModerateLostFoundReportInput,
  type PetSpecies,
} from '@adoptafacil/contracts';
import type { RequestUser } from '../../core/auth/auth.types';
import { AuditService } from '../../core/audit/audit.service';
import { PlansService } from '../../core/plans/plans.service';
import { STORAGE_PORT, type StoragePort } from '../../core/storage/storage.port';
import { parseStorageKey } from '../../core/storage/storage-keys';
import { PrismaService } from '../../prisma/prisma.service';
import { InvalidImageError, sanitizeImage } from './image-sanitizer';

/** Roles de una cuenta de ORGANIZACIÓN que publican avisos (p. ej. los
 *  animales que recibió la fundación). Una cuenta Persona gestiona su tenant. */
export const LOST_FOUND_ORG_ROLES: readonly string[] = [
  Role.Owner,
  Role.Administrator,
  Role.Operator,
];

/** Avisos activos y vigentes a la vez. Una persona rara vez tiene más de uno;
 *  el tope frena el spam. Una organización recibe muchos animales en diciembre. */
export const MAX_ACTIVE_REPORTS_PERSON = 3;
export const MAX_ACTIVE_REPORTS_ORGANIZATION = 50;

/** Tamaño máximo de una foto (el navegador ya la reduce antes de subirla). */
export const LOST_FOUND_PHOTO_MAX_MB = 8;

const DEFAULT_PAGE = 24;
const MAX_PAGE = 50;

export function clampLimit(limit: number | undefined): number {
  if (!limit || Number.isNaN(limit)) return DEFAULT_PAGE;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_PAGE);
}

/** Solo el primer nombre de quien publica se muestra en público. */
export function publisherFirstName(displayName: string | undefined | null): string {
  const first = (displayName ?? '').trim().split(/\s+/)[0];
  return first ? first.slice(0, 40) : 'Una persona';
}

interface UploadedPhoto {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname: string;
}

interface RawPublicReport {
  id: string;
  kind: LostFoundKind;
  species: PetSpecies;
  petName: string | null;
  description: string;
  department: string;
  city: string;
  neighborhood: string;
  happenedOn: string;
  photoRefs: string[] | null;
  status: string;
  publisher: { type: 'person' | 'organization'; name: string; slug?: string | null } | null;
  createdAt: string;
  expiresAt: string;
}

type RawModerationItem = RawPublicReport & {
  organizationId: string;
  moderationStatus: string;
  flagCount: number;
  moderationReason: string | null;
  flagReasons: string[] | null;
};

function opt<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

/** Mensajes de las funciones de la base → respuestas HTTP claras. */
function mapDbError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/report not found/i.test(message)) throw new NotFoundException('Aviso no encontrado.');
  if (/cannot flag own report/i.test(message)) {
    throw new ForbiddenException('No puedes reportar un aviso de tu propia cuenta.');
  }
  if (/already flagged|23505|duplicate key/i.test(message)) {
    throw new ConflictException('Ya reportaste este aviso. Gracias, lo revisaremos.');
  }
  if (/invalid transition/i.test(message)) {
    throw new ConflictException('El aviso ya no admite ese cambio.');
  }
  if (/reason is required/i.test(message)) {
    throw new BadRequestException('El motivo es obligatorio para ocultar.');
  }
  throw error;
}

/**
 * Perdidos y encontrados: avisos públicos de animales perdidos o encontrados.
 *
 * - El aviso vive en el tenant de quien lo publica (RLS normal). La app solo
 *   inserta y lee: el estado cambia por funciones SECURITY DEFINER acotadas.
 * - Lo público pasa por funciones que nunca devuelven el teléfono ni la señal
 *   particular. El contacto exige sesión y cada consulta queda auditada.
 * - Las fotos se limpian de metadatos (GPS) en el servidor antes de guardarse.
 */
@Injectable()
export class LostFoundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  // -------------------------------------------------------------------------
  // Quién puede publicar
  // -------------------------------------------------------------------------

  /** Una Persona publica en su tenant personal; en una cuenta de
   *  organización, solo Owner/Administrator/Operator (deny-by-default). */
  private async assertCanPublish(actor: RequestUser, tx: Prisma.TransactionClient): Promise<void> {
    if (actor.accountType === 'person') return;
    const roles = await tx.userRole.findMany({ where: { userId: actor.id } });
    if (!roles.some((r) => LOST_FOUND_ORG_ROLES.includes(r.role))) {
      throw new ForbiddenException('Tu rol no permite publicar avisos.');
    }
  }

  // -------------------------------------------------------------------------
  // Fotos
  // -------------------------------------------------------------------------

  async uploadPhoto(
    actor: RequestUser,
    file: UploadedPhoto | undefined,
  ): Promise<LostFoundPhotoUpload> {
    if (!file?.buffer) throw new BadRequestException('Adjunta una foto (campo "file").');
    if (file.size > LOST_FOUND_PHOTO_MAX_MB * 1024 * 1024) {
      throw new PayloadTooLargeException(`La foto supera ${LOST_FOUND_PHOTO_MAX_MB} MB.`);
    }
    await this.prisma.withOrgContext(actor.organizationId, (tx) =>
      this.assertCanPublish(actor, tx),
    );

    let clean;
    try {
      clean = sanitizeImage(file.buffer);
    } catch (error) {
      if (error instanceof InvalidImageError) throw new BadRequestException(error.message);
      throw error;
    }

    await this.plans.assertStorageAvailable(actor.organizationId, clean.data.length);
    const extension = clean.contentType === 'image/png' ? 'png' : 'jpg';
    const stored = await this.storage.createUploadTarget({
      organizationId: actor.organizationId,
      filename: `perdidos-encontrados.${extension}`,
      contentType: clean.contentType,
      visibility: 'public',
    });
    await this.storage.saveObject(stored.key, clean.data, clean.contentType);
    await this.audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      action: 'lost_found_report.photo_uploaded',
      entityType: 'storage_object',
      entityId: stored.key,
      metadata: { bytes: clean.data.length },
    });
    return { storageRef: stored.key, url: this.storage.resolvePublicUrl(stored.key) };
  }

  /** Solo fotos públicas del propio tenant, sin repetir. */
  private assertOwnPhotoRefs(actor: RequestUser, refs: string[]): void {
    if (new Set(refs).size !== refs.length) {
      throw new BadRequestException('Hay fotos repetidas.');
    }
    for (const ref of refs) {
      const parsed = parseStorageKey(ref);
      if (
        !parsed ||
        parsed.visibility !== 'public' ||
        parsed.organizationId !== actor.organizationId
      ) {
        throw new BadRequestException('Una de las fotos no es válida. Súbela de nuevo.');
      }
    }
  }

  // -------------------------------------------------------------------------
  // Publicar y gestionar los propios avisos
  // -------------------------------------------------------------------------

  private toOwnReport(row: LostFoundReportRow): LostFoundReport {
    return {
      id: row.id,
      organizationId: row.organizationId,
      kind: row.kind as LostFoundKind,
      species: row.species as PetSpecies,
      petName: opt(row.petName),
      description: row.description,
      privateDetail: opt(row.privateDetail),
      department: row.department,
      city: row.city,
      neighborhood: row.neighborhood,
      happenedOn: row.happenedOn.toISOString().slice(0, 10),
      photos: (row.photoRefs ?? []).map((ref) => ({
        storageRef: ref,
        url: this.storage.resolvePublicUrl(ref),
      })),
      status: row.status as LostFoundStatus,
      contactName: row.contactName,
      contactPhone: opt(row.contactPhone),
      flagCount: row.flagCount,
      moderationReason: opt(row.moderationReason),
      closedAt: row.closedAt?.toISOString(),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async create(actor: RequestUser, input: CreateLostFoundReportInput): Promise<LostFoundReport> {
    const organizationId = actor.organizationId;
    const photoRefs = input.photoRefs ?? [];
    this.assertOwnPhotoRefs(actor, photoRefs);

    return this.prisma.withOrgContext(organizationId, async (tx) => {
      await this.assertCanPublish(actor, tx);

      const max =
        actor.accountType === 'person'
          ? MAX_ACTIVE_REPORTS_PERSON
          : MAX_ACTIVE_REPORTS_ORGANIZATION;
      const active = await tx.lostFoundReport.count({
        where: { status: 'active', expiresAt: { gt: new Date() } },
      });
      if (active >= max) {
        throw new ConflictException(
          `Ya tienes ${active} avisos activos. Cierra uno antes de publicar otro.`,
        );
      }

      const user = await tx.user.findUnique({ where: { id: actor.id } });
      const row = await tx.lostFoundReport.create({
        data: {
          organizationId,
          createdByUserId: actor.id,
          publisherType: actor.accountType === 'person' ? 'person' : 'organization',
          publisherName: publisherFirstName(user?.displayName),
          kind: input.kind,
          species: input.species,
          petName: input.petName ?? null,
          description: input.description,
          privateDetail: input.privateDetail ?? null,
          department: input.department,
          city: input.city,
          neighborhood: input.neighborhood,
          happenedOn: new Date(`${input.happenedOn}T00:00:00Z`),
          photoRefs,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          // El trigger de la base fuerza estado, reportes y vigencia.
          expiresAt: new Date(),
        },
      });
      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: actor.id,
        action: 'lost_found_report.created',
        entityType: 'lost_found_report',
        entityId: row.id,
        // Sin datos personales: ni teléfono ni nombre.
        metadata: { kind: input.kind, species: input.species, consent: true },
      });
      return this.toOwnReport(row);
    });
  }

  async mine(actor: RequestUser): Promise<LostFoundReport[]> {
    return this.prisma.withOrgContext(actor.organizationId, async (tx) => {
      await this.assertCanPublish(actor, tx);
      const rows = await tx.lostFoundReport.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
      return rows.map((r) => this.toOwnReport(r));
    });
  }

  async ownerAction(
    actor: RequestUser,
    id: string,
    action: LostFoundOwnerAction,
  ): Promise<LostFoundReport> {
    await this.prisma.withOrgContext(actor.organizationId, (tx) =>
      this.assertCanPublish(actor, tx),
    );
    try {
      await this.prisma.$queryRaw(
        Prisma.sql`SELECT lost_found_report_owner_action(${id}::uuid, ${actor.organizationId}::uuid, ${actor.id}::uuid, ${action}) AS data`,
      );
    } catch (error) {
      mapDbError(error);
    }
    const row = await this.prisma.withOrgContext(actor.organizationId, (tx) =>
      tx.lostFoundReport.findUnique({ where: { id } }),
    );
    if (!row) throw new NotFoundException('Aviso no encontrado.');
    return this.toOwnReport(row);
  }

  // -------------------------------------------------------------------------
  // Vista pública (sin sesión) y contacto (con sesión)
  // -------------------------------------------------------------------------

  private toPublic(raw: RawPublicReport): LostFoundReportPublic {
    const publisher: LostFoundPublisher = {
      type: raw.publisher?.type === 'organization' ? 'organization' : 'person',
      name: raw.publisher?.name ?? 'Una persona',
      ...(raw.publisher?.slug ? { slug: raw.publisher.slug } : {}),
    };
    return {
      id: raw.id,
      kind: raw.kind,
      species: raw.species,
      petName: opt(raw.petName),
      description: raw.description,
      department: raw.department,
      city: raw.city,
      neighborhood: raw.neighborhood,
      happenedOn: raw.happenedOn,
      photos: (raw.photoRefs ?? []).map((ref) => ({
        storageRef: ref,
        url: this.storage.resolvePublicUrl(ref),
      })),
      status: raw.status as LostFoundReportPublic['status'],
      publisher,
      createdAt: raw.createdAt,
      expiresAt: raw.expiresAt,
    };
  }

  async listPublic(params: {
    limit: number;
    offset: number;
    kind?: LostFoundKind;
    species?: PetSpecies;
    city?: string;
    reunited?: boolean;
  }): Promise<LostFoundReportsPage> {
    const take = clampLimit(params.limit);
    const skip = Math.max(params.offset || 0, 0);
    const rows = await this.prisma.$queryRaw<
      Array<{ data: { items: RawPublicReport[]; total: number } }>
    >(
      Prisma.sql`SELECT public_lost_found_reports(${take}::int, ${skip}::int, ${params.kind ?? null}::text, ${params.species ?? null}::text, ${params.city ?? null}::text, ${params.reunited === true}::boolean) AS data`,
    );
    const data = rows[0]?.data ?? { items: [], total: 0 };
    return {
      items: (data.items ?? []).map((r) => this.toPublic(r)),
      total: Number(data.total ?? 0),
      limit: take,
      offset: skip,
    };
  }

  async getPublic(id: string): Promise<LostFoundReportPublic | null> {
    const rows = await this.prisma.$queryRaw<Array<{ data: RawPublicReport | null }>>(
      Prisma.sql`SELECT public_lost_found_report(${id}::uuid) AS data`,
    );
    const raw = rows[0]?.data ?? null;
    return raw ? this.toPublic(raw) : null;
  }

  async contact(actor: RequestUser, id: string): Promise<LostFoundContact> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ data: LostFoundContact }>>(
        Prisma.sql`SELECT lost_found_report_contact(${id}::uuid, ${actor.id}::uuid) AS data`,
      );
      return rows[0].data;
    } catch (error) {
      mapDbError(error);
    }
  }

  async flag(
    actor: RequestUser,
    id: string,
    input: FlagLostFoundReportInput,
  ): Promise<{ flagCount: number; hidden: boolean }> {
    try {
      const rows = await this.prisma.$queryRaw<
        Array<{ data: { flagCount: number; hidden: boolean } }>
      >(
        Prisma.sql`SELECT lost_found_report_flag(${id}::uuid, ${actor.id}::uuid, ${actor.organizationId}::uuid, ${input.reason}, ${input.note ?? null}) AS data`,
      );
      return rows[0].data;
    } catch (error) {
      mapDbError(error);
    }
  }

  // -------------------------------------------------------------------------
  // Moderación de plataforma
  // -------------------------------------------------------------------------

  private toModerationItem(raw: RawModerationItem): LostFoundModerationItem {
    return {
      ...this.toPublic(raw),
      organizationId: raw.organizationId,
      moderationStatus: raw.moderationStatus as LostFoundStatus,
      flagCount: Number(raw.flagCount ?? 0),
      flagReasons: (raw.flagReasons ?? []) as LostFoundFlagReason[],
      moderationReason: opt(raw.moderationReason),
    };
  }

  async moderationQueue(
    limit: number,
    offset: number,
    status?: LostFoundStatus,
  ): Promise<LostFoundReportsPage<LostFoundModerationItem>> {
    const take = clampLimit(limit);
    const skip = Math.max(offset || 0, 0);
    const rows = await this.prisma.$queryRaw<
      Array<{ data: { items: RawModerationItem[]; total: number } }>
    >(
      Prisma.sql`SELECT lost_found_moderation_queue(${take}::int, ${skip}::int, ${status ?? null}::text) AS data`,
    );
    const data = rows[0]?.data ?? { items: [], total: 0 };
    return {
      items: (data.items ?? []).map((r) => this.toModerationItem(r)),
      total: Number(data.total ?? 0),
      limit: take,
      offset: skip,
    };
  }

  async moderate(
    reviewerUserId: string,
    id: string,
    input: ModerateLostFoundReportInput,
  ): Promise<LostFoundModerationItem> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ data: RawModerationItem }>>(
        Prisma.sql`SELECT lost_found_report_moderate(${id}::uuid, ${input.decision}, ${reviewerUserId}::uuid, ${input.reason ?? null}) AS data`,
      );
      return this.toModerationItem(rows[0].data);
    } catch (error) {
      mapDbError(error);
    }
  }
}
