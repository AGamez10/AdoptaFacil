import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/** Same wall-clock as UTC in winter and in summer (any UTC alias passes). */
export const SESSION_ZONE_SQL = Prisma.sql`
  SELECT current_setting('TimeZone') AS name,
         bool_and((t AT TIME ZONE current_setting('TimeZone')) = (t AT TIME ZONE 'UTC')) AS utc
    FROM (VALUES (timestamptz '2026-01-15 12:00:00+00'), (timestamptz '2026-07-15 12:00:00+00')) AS v(t)`;

/**
 * Auditoría run-8 (R6-04): every TIMESTAMP column is UTC without a zone, and
 * Postgres fills `DEFAULT now()` and trigger timestamps in the SESSION's zone.
 * A database left in America/Bogota shifts those by five hours. The migration
 * sets UTC on the database; this refuses to start in production if the
 * sessions the API opens are still in another zone (and warns elsewhere).
 */
@Injectable()
export class DatabaseTimezoneCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(DatabaseTimezoneCheck.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    let zone: { name: string; utc: boolean };
    try {
      zone = await this.sessionZone();
    } catch (error) {
      // The database may not be up yet (see PrismaService.onModuleInit).
      this.logger.warn(`Could not read the database time zone: ${(error as Error).message}`);
      return;
    }
    if (zone.utc) return;
    const message =
      `PostgreSQL usa la zona "${zone.name}" y AdoptaFácil guarda todas las fechas en UTC. ` +
      "Ejecuta como dueño de la base: ALTER DATABASE <base> SET timezone TO 'UTC'; y reinicia la API.";
    if (process.env.NODE_ENV === 'production') {
      throw new Error(message);
    }
    this.logger.warn(message);
  }

  async sessionZone(): Promise<{ name: string; utc: boolean }> {
    const rows =
      await this.prisma.$queryRaw<Array<{ name: string; utc: boolean }>>(SESSION_ZONE_SQL);
    return rows[0] ?? { name: 'unknown', utc: false };
  }
}
