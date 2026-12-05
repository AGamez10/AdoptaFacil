import { PrismaClient } from '@prisma/client';
import { SESSION_ZONE_SQL } from '../src/prisma/database-timezone.check';

/**
 * Run-8 (R6-04): the boot check's query against a real PostgreSQL. UTC and
 * its aliases pass; a zone with an offset (or with summer time) does not.
 */
describe('database time zone check (run-8, R6-04)', () => {
  const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  afterAll(() => db.$disconnect());

  async function zoneIn(timezone: string) {
    return db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL timezone TO '${timezone}'`);
      const rows = await tx.$queryRaw<Array<{ name: string; utc: boolean }>>(SESSION_ZONE_SQL);
      return rows[0];
    });
  }

  it('accepts UTC under any of its names', async () => {
    for (const zone of ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT']) {
      expect(await zoneIn(zone)).toEqual({ name: zone, utc: true });
    }
  });

  it('flags Bogotá, and a zone that is UTC only in winter', async () => {
    expect((await zoneIn('America/Bogota')).utc).toBe(false);
    expect((await zoneIn('Europe/London')).utc).toBe(false);
  });

  it('the migrated test database itself runs in UTC', async () => {
    const rows = await db.$queryRaw<Array<{ utc: boolean }>>(SESSION_ZONE_SQL);
    expect(rows[0]?.utc).toBe(true);
  });
});
