import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  LostFoundKind,
  LostFoundStatus,
  Role,
  type CreateLostFoundReportInput,
  type FlagLostFoundReportInput,
  type LostFoundContact,
  type LostFoundModerationItem,
  type LostFoundOwnerActionInput,
  type LostFoundPhotoUpload,
  type LostFoundReport,
  type LostFoundReportPublic,
  type LostFoundReportsPage,
  type ModerateLostFoundReportInput,
  type PetSpecies,
} from '@adoptafacil/contracts';
import type { RequestUser } from '../../core/auth/auth.types';
import { CurrentUser } from '../../core/auth/current-user.decorator';
import { JwtAuthGuard } from '../../core/auth/jwt-auth.guard';
import { ZodValidationPipe } from '../../core/auth/zod-validation.pipe';
import { RequireFeature } from '../../core/features';
import { Roles } from '../../core/rbac/roles.decorator';
import { RolesGuard } from '../../core/rbac/roles.guard';
import { LOST_FOUND_PHOTO_MAX_MB, LostFoundService } from './lost-found.service';
import {
  createLostFoundReportSchema,
  flagLostFoundReportSchema,
  lostFoundOwnerActionSchema,
  moderateLostFoundReportSchema,
} from './lost-found.schemas';
import { UserThrottlerGuard } from './user-throttler.guard';

const HOUR = 60 * 60_000;

function parseKind(value?: string): LostFoundKind | undefined {
  return value && (Object.values(LostFoundKind) as string[]).includes(value)
    ? (value as LostFoundKind)
    : undefined;
}

function parseSpecies(value?: string): PetSpecies | undefined {
  return value === 'dog' || value === 'cat' || value === 'other' ? value : undefined;
}

function parseStatus(value?: string): LostFoundStatus | undefined {
  return value && (Object.values(LostFoundStatus) as string[]).includes(value)
    ? (value as LostFoundStatus)
    : undefined;
}

function parseCity(value?: string): string | undefined {
  const city = value?.trim();
  return city ? city.slice(0, 80) : undefined;
}

/** Minimal shape of a multer memory-storage file. */
interface UploadedFileLike {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname: string;
}

/**
 * Vista PÚBLICA (sin sesión): avisos activos y vigentes, sin teléfono ni
 * señal particular, vía funciones SECURITY DEFINER acotadas.
 */
@RequireFeature('lostFound')
@Controller('public/lost-found')
export class PublicLostFoundController {
  constructor(private readonly service: LostFoundService) {}

  @Get()
  list(
    @Query('kind') kind?: string,
    @Query('species') species?: string,
    @Query('city') city?: string,
    @Query('reunited') reunited?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<LostFoundReportsPage> {
    return this.service.listPublic({
      limit: Number(limit),
      offset: Number(offset),
      kind: parseKind(kind),
      species: parseSpecies(species),
      city: parseCity(city),
      reunited: reunited === 'true',
    });
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string): Promise<LostFoundReportPublic> {
    const found = await this.service.getPublic(id);
    if (!found) throw new NotFoundException('Aviso no encontrado.');
    return found;
  }
}

/**
 * Publicar y gestionar avisos, ver el contacto y reportar (cualquier cuenta con
 * sesión). Sin `@Roles` porque una Persona no tiene roles de organización: el
 * servicio exige Owner/Administrator/Operator en una cuenta de organización.
 * Los límites van por cuenta (ver UserThrottlerGuard).
 */
@RequireFeature('lostFound')
@Controller('lost-found')
@UseGuards(JwtAuthGuard, UserThrottlerGuard)
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class LostFoundController {
  constructor(private readonly service: LostFoundService) {}

  /** Foto limpia de metadatos (GPS). Se sube antes de publicar el aviso. */
  @Post('photos')
  @Throttle({ default: { limit: 30, ttl: HOUR } })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: LOST_FOUND_PHOTO_MAX_MB * 1024 * 1024 } }),
  )
  uploadPhoto(
    @CurrentUser() actor: RequestUser,
    @UploadedFile() file: UploadedFileLike | undefined,
  ): Promise<LostFoundPhotoUpload> {
    return this.service.uploadPhoto(actor, file);
  }

  // Cuenta también los intentos con errores del formulario; el tope real de
  // spam es el de avisos activos (3 por persona) que aplica el servicio.
  @Post()
  @Throttle({ default: { limit: 20, ttl: HOUR } })
  create(
    @CurrentUser() actor: RequestUser,
    @Body(new ZodValidationPipe(createLostFoundReportSchema)) dto: CreateLostFoundReportInput,
  ): Promise<LostFoundReport> {
    return this.service.create(actor, dto);
  }

  @Get('mine')
  mine(@CurrentUser() actor: RequestUser): Promise<LostFoundReport[]> {
    return this.service.mine(actor);
  }

  /** Volvió a casa, cerrar o renovar 30 días (solo quien lo publicó). */
  @Patch(':id')
  ownerAction(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(lostFoundOwnerActionSchema)) dto: LostFoundOwnerActionInput,
  ): Promise<LostFoundReport> {
    return this.service.ownerAction(actor, id, dto.action);
  }

  /** Teléfono de contacto. Cada consulta queda auditada a nombre de la cuenta. */
  @Get(':id/contact')
  @Throttle({ default: { limit: 30, ttl: HOUR } })
  contact(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LostFoundContact> {
    return this.service.contact(actor, id);
  }

  @Post(':id/flag')
  @Throttle({ default: { limit: 20, ttl: HOUR } })
  flag(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(flagLostFoundReportSchema)) dto: FlagLostFoundReportInput,
  ): Promise<{ flagCount: number; hidden: boolean }> {
    return this.service.flag(actor, id, dto);
  }
}

/** Moderación de plataforma: avisos reportados u ocultos. */
@RequireFeature('lostFound')
@Controller('platform/lost-found')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PlatformAdmin, Role.PlatformSuperAdmin)
export class LostFoundModerationController {
  constructor(private readonly service: LostFoundService) {}

  @Get()
  queue(
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<LostFoundReportsPage<LostFoundModerationItem>> {
    return this.service.moderationQueue(Number(limit), Number(offset), parseStatus(status));
  }

  @Patch(':id/moderate')
  moderate(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(moderateLostFoundReportSchema)) dto: ModerateLostFoundReportInput,
  ): Promise<LostFoundModerationItem> {
    return this.service.moderate(actor.id, id, dto);
  }
}
