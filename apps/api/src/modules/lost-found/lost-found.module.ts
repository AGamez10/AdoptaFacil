import { Module } from '@nestjs/common';
import { AuthModule } from '../../core/auth/auth.module';
import {
  LostFoundController,
  LostFoundModerationController,
  PublicLostFoundController,
} from './lost-found.controller';
import { LostFoundService } from './lost-found.service';
import { UserThrottlerGuard } from './user-throttler.guard';

/**
 * Perdidos y encontrados: avisos públicos de animales perdidos o encontrados
 * (temporada de pólvora, emergencias). Detrás de FEATURE_LOST_FOUND.
 * Consume core (tenant/auth/rbac/audit/storage/plans), proveedores globales;
 * AuthModule para el JwtAuthGuard y el almacenamiento del limitador.
 */
@Module({
  imports: [AuthModule],
  controllers: [PublicLostFoundController, LostFoundController, LostFoundModerationController],
  providers: [LostFoundService, UserThrottlerGuard],
})
export class LostFoundModule {}
