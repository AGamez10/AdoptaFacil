import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { STORAGE_PORT, type StoragePort } from '../src/core/storage/storage.port';
import { DocumentsService } from '../src/modules/org/documents.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_ORG } from './support/legal';

/**
 * Auditoría run-5 H3 (evasión de AF-N01): bajar a "En proceso", cambiar NIT,
 * razón social y nombre, y volver sola a Formalizada con el RUT y la Cámara
 * aprobados para la identidad anterior. Ahora solo cuentan los documentos que
 * la plataforma aprobó después del cambio.
 */
describe('AF-N01 / run-5 H3: a new legal identity needs documents approved after the change', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgs: string[] = [];

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    await app.init();
    server = app.getHttpServer();
  });
  afterAll(async () => {
    await purgeOrganizations(admin, orgs);
    await admin.$disconnect();
    await app?.close();
  });

  async function approveDocuments(orgId: string, version: number, reviewedAt: Date) {
    for (const type of ['rut', 'existence_representation_certificate']) {
      const storageRef = `organizations/${orgId}/documents/${randomUUID()}.pdf`;
      await app.get<StoragePort>(STORAGE_PORT).saveObject(storageRef, Buffer.from('%PDF-1.4'));
      await admin.organizationDocument.create({
        data: { organizationId: orgId, type, storageRef, version, status: 'approved', reviewedAt },
      });
    }
  }

  it('down, rename, back up: refused until the platform approves new documents', async () => {
    const reg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Pequeño',
        displayName: 'Owner',
        email: `r5h3-${randomUUID()}@test.local`,
        password: 'password-1234',
      })
      .expect(201);
    const orgId = reg.body.user.organizationId as string;
    orgs.push(orgId);
    const auth = { Authorization: `Bearer ${reg.body.tokens.accessToken}` };
    const digits = () => randomUUID().replace(/\D/g, '').padEnd(5, '7').slice(0, 5);
    const nitA = `9001${digits()}-1`;
    const nitB = `8605${digits()}-3`;
    await request(server)
      .put('/org/profile')
      .set(auth)
      .send({ nit: nitA, legalName: 'Refugio Pequeño' })
      .expect(200);
    await admin.organization.update({ where: { id: orgId }, data: { status: 'approved' } });
    // RUT and Cámara approved by the platform for NIT A.
    await approveDocuments(orgId, 1, new Date());
    const persistLevel = () =>
      app
        .get(PrismaService)
        .withOrgContext(orgId, (tx) =>
          app.get(DocumentsService).recomputeAndPersistVerification(tx, orgId),
        );
    const storedLevel = async () =>
      (
        (await admin.organizationProfile.findUniqueOrThrow({ where: { organizationId: orgId } }))
          .verificationLevel as { level?: number } | null
      )?.level ?? 0;
    await persistLevel();
    expect(await storedLevel()).toBeGreaterThanOrEqual(2);

    const go = (targetState: string, reason?: string) =>
      request(server)
        .post('/org/formalization/transitions')
        .set(auth)
        .send({ targetState, ...(reason ? { reason } : {}) });
    await go('en_proceso').expect(201);
    await go('formalizada').expect(201);
    await request(server).put('/org/profile').set(auth).send({ nit: nitB }).expect(409);

    // The bypass: down one step, rewrite the identity, try to climb back.
    await go('en_proceso', 'corrección de datos').expect(201);
    await request(server)
      .put('/org/profile')
      .set(auth)
      .send({
        nit: nitB,
        legalName: 'Fundación Nacional Famosa',
        name: 'Fundación Nacional Famosa',
      })
      .expect(200);
    // Run-6 R6-03: the public "Verificado" seal does not carry over to the new identity.
    expect(await storedLevel()).toBeLessThan(2);
    const refused = await go('formalizada').expect(400);
    expect(JSON.stringify(refused.body)).toMatch(/rut/);
    expect(
      (await admin.organizationProfile.findUniqueOrThrow({ where: { organizationId: orgId } }))
        .formalizationState,
    ).toBe('en_proceso');

    // A rename alone (the public name) also counts as a new identity.
    const renamedOnly = await admin.organizationProfile.findUniqueOrThrow({
      where: { organizationId: orgId },
    });
    expect(renamedOnly.legalIdentityChangedAt).not.toBeNull();

    // The platform reviews and approves papers for the NEW identity: now it may climb.
    await approveDocuments(orgId, 2, new Date(Date.now() + 1000));
    await go('formalizada').expect(201);
  });

  it('renaming the organization alone stamps the change too', async () => {
    const reg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Nombre',
        displayName: 'Owner',
        email: `r5h3n-${randomUUID()}@test.local`,
        password: 'password-1234',
      })
      .expect(201);
    const orgId = reg.body.user.organizationId as string;
    orgs.push(orgId);
    const auth = { Authorization: `Bearer ${reg.body.tokens.accessToken}` };
    await request(server).put('/org/profile').set(auth).send({ description: 'x' }).expect(200);
    const before = await admin.organizationProfile.findUniqueOrThrow({
      where: { organizationId: orgId },
    });
    await request(server)
      .put('/org/profile')
      .set(auth)
      .send({ name: 'Fundación Otro Nombre' })
      .expect(200);
    const after = await admin.organizationProfile.findUniqueOrThrow({
      where: { organizationId: orgId },
    });
    expect(after.legalIdentityChangedAt).not.toBeNull();
    expect(after.legalIdentityChangedAt?.getTime() ?? 0).toBeGreaterThan(
      before.legalIdentityChangedAt?.getTime() ?? 0,
    );
  });

  it('run-6 R6-04: the stamp is UTC whatever the database time zone is', async () => {
    const reg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Zona',
        displayName: 'Owner',
        email: `r6r4-${randomUUID()}@test.local`,
        password: 'password-1234',
      })
      .expect(201);
    const orgId = reg.body.user.organizationId as string;
    orgs.push(orgId);
    const auth = { Authorization: `Bearer ${reg.body.tokens.accessToken}` };
    await request(server).put('/org/profile').set(auth).send({ description: 'x' }).expect(200);
    for (const zone of ['America/Bogota', 'Asia/Tokyo']) {
      await admin.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL timezone = '${zone}'`);
        await tx.$executeRawUnsafe(
          `UPDATE organization_profiles SET legal_name = $1 WHERE organization_id = $2::uuid`,
          `Razón ${zone}`,
          orgId,
        );
      });
      const stamp = (
        await admin.organizationProfile.findUniqueOrThrow({ where: { organizationId: orgId } })
      ).legalIdentityChangedAt;
      expect(Math.abs((stamp?.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
    }
  });
});
