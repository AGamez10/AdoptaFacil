import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { purgeOrganizations } from './support/cleanup';

/**
 * RNF03 gate · Perdidos y encontrados: lost_found_reports,
 * lost_found_report_flags. Conecta como el rol NO superusuario de la app.
 * Además prueba que la app no puede cambiar el estado de un aviso, ni borrarlo,
 * ni escribir reportes directo (solo vía funciones SECURITY DEFINER), y que un
 * aviso nace activo y sin reportes aunque el cliente mande otra cosa.
 */
const APP_DATABASE_URL =
  process.env.DATABASE_URL_APP ??
  'postgresql://adoptafacil_app:adoptafacil_app@localhost:5433/adoptafacil?schema=public';

async function withOrgContext<T>(
  prisma: PrismaClient,
  organizationId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
    return fn(tx);
  });
}

const reportData = (organizationId: string, tag: string) => ({
  organizationId,
  createdByUserId: randomUUID(),
  publisherType: 'person',
  publisherName: `Ana ${tag}`,
  kind: 'lost',
  species: 'dog',
  description: `Perro criollo ${tag}`,
  department: 'Antioquia',
  city: 'Medellín',
  neighborhood: 'Laureles',
  happenedOn: new Date('2026-12-07T00:00:00Z'),
  contactName: 'Ana',
  contactPhone: '3001234567',
  expiresAt: new Date(),
});

describe('RLS (lost_found_reports, lost_found_report_flags)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: APP_DATABASE_URL } } });
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgA = randomUUID();
  const orgB = randomUUID();
  let reportA = '';
  let reportB = '';

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.organization.createMany({
      data: [
        { id: orgA, name: 'Org A' },
        { id: orgB, name: 'Org B' },
      ],
      skipDuplicates: true,
    });
    reportA = (
      await withOrgContext(prisma, orgA, (tx) =>
        tx.lostFoundReport.create({ data: reportData(orgA, 'A') }),
      )
    ).id;
    reportB = (
      await withOrgContext(prisma, orgB, (tx) =>
        tx.lostFoundReport.create({ data: reportData(orgB, 'B') }),
      )
    ).id;
    // Un reporte de la comunidad sobre el aviso de B (lo siembra el superusuario).
    await admin.lostFoundReportFlag.create({
      data: {
        organizationId: orgB,
        reportId: reportB,
        reporterUserId: randomUUID(),
        reason: 'scam',
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await purgeOrganizations(admin, [orgA, orgB]);
    await admin.$disconnect();
  });

  it('no-leak: Org A sees only its own reports and flags, never Org B', async () => {
    await withOrgContext(prisma, orgA, async (tx) => {
      expect((await tx.lostFoundReport.findMany()).map((r) => r.id)).toEqual([reportA]);
      expect(await tx.lostFoundReportFlag.findMany()).toHaveLength(0);
    });
    await withOrgContext(prisma, orgB, async (tx) => {
      expect((await tx.lostFoundReport.findMany()).map((r) => r.id)).toEqual([reportB]);
      expect(await tx.lostFoundReportFlag.findMany()).toHaveLength(1);
    });
  });

  it('no-leak: with no tenant context, nothing is visible', async () => {
    expect(await prisma.lostFoundReport.findMany()).toHaveLength(0);
    expect(await prisma.lostFoundReportFlag.findMany()).toHaveLength(0);
  });

  it('no-leak: WITH CHECK blocks publishing a report for another org', async () => {
    await expect(
      withOrgContext(prisma, orgA, (tx) =>
        tx.lostFoundReport.create({ data: reportData(orgB, 'X') }),
      ),
    ).rejects.toThrow();
  });

  it('no-leak: the app role cannot update or delete any report, not even its own', async () => {
    await expect(
      withOrgContext(prisma, orgA, (tx) =>
        tx.lostFoundReport.update({ where: { id: reportA }, data: { status: 'reunited' } }),
      ),
    ).rejects.toThrow();
    await expect(
      withOrgContext(prisma, orgA, (tx) =>
        tx.lostFoundReport.update({
          where: { id: reportA },
          data: { expiresAt: new Date('2030-01-01') },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      withOrgContext(prisma, orgA, (tx) => tx.lostFoundReport.delete({ where: { id: reportA } })),
    ).rejects.toThrow();
  });

  it('no-leak: the app role cannot write flags directly', async () => {
    await expect(
      withOrgContext(prisma, orgB, (tx) =>
        tx.lostFoundReportFlag.create({
          data: {
            organizationId: orgB,
            reportId: reportB,
            reporterUserId: randomUUID(),
            reason: 'fake',
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('no-leak: a report inserted as hidden/flagged/long-lived is forced active, clean, 30 days', async () => {
    const row = await withOrgContext(prisma, orgA, (tx) =>
      tx.lostFoundReport.create({
        data: {
          ...reportData(orgA, 'forced'),
          status: 'reunited',
          flagCount: 99,
          moderationReason: 'x',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
        },
      }),
    );
    expect(row.status).toBe('active');
    expect(row.flagCount).toBe(0);
    expect(row.moderationReason).toBeNull();
    const days = (row.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
  });

  it('the public function never returns the phone or the private detail', async () => {
    const rows = await prisma.$queryRaw<Array<{ data: unknown }>>(
      Prisma.sql`SELECT public_lost_found_report(${reportA}::uuid) AS data`,
    );
    const json = JSON.stringify(rows[0].data);
    expect(json).toContain(reportA);
    expect(json).not.toContain('3001234567');
    expect(json).not.toContain('contactPhone');
    expect(json).not.toContain('privateDetail');
  });

  it('an owner action with another tenant id does nothing (report not found)', async () => {
    await expect(
      prisma.$queryRaw(
        Prisma.sql`SELECT lost_found_report_owner_action(${reportB}::uuid, ${orgA}::uuid, ${randomUUID()}::uuid, 'close')`,
      ),
    ).rejects.toThrow(/report not found/);
    const b = await admin.lostFoundReport.findUnique({ where: { id: reportB } });
    expect(b?.status).toBe('active');
  });
});
