import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { JPEG_WITH_GPS } from '../src/modules/lost-found/image-sanitizer.fixtures';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_ORG, LEGAL_PERSON } from './support/legal';
import { approveTestOrganization } from './support/organization-status';

/**
 * Perdidos y encontrados: publicar con cuenta, vista pública sin teléfono,
 * contacto con sesión y auditado, fotos sin GPS, tope de avisos activos,
 * reportes que ocultan solo, acciones de quien publicó y moderación. La
 * no-filtración a nivel de base vive en `rls-no-leak-lost-found.integration-spec.ts`.
 */
describe('Lost & found reports', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';
  const city = `Ciudad ${randomUUID().slice(0, 8)}`;
  const phone = '+57 311 555 0199';

  interface Actor {
    token: string;
    orgId: string;
    userId: string;
  }

  async function registerPerson(tag: string, displayName = 'Camila Rojas'): Promise<Actor> {
    const res = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName,
        email: `lf-${tag}-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    orgIds.push(res.body.user.organizationId);
    return {
      token: res.body.tokens.accessToken,
      orgId: res.body.user.organizationId,
      userId: res.body.user.id,
    };
  }

  async function orgActorWithRoles(tag: string, roles: string[], name = `Org ${tag}`) {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: name,
        displayName: 'Owner',
        email: `lf-${tag}-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    const actor: Actor = {
      token: res.body.tokens.accessToken,
      orgId: res.body.user.organizationId,
      userId: res.body.user.id,
    };
    orgIds.push(actor.orgId);
    await admin.userRole.deleteMany({ where: { userId: actor.userId } });
    for (const role of roles) {
      await admin.userRole.create({
        data: { organizationId: actor.orgId, userId: actor.userId, role },
      });
    }
    return actor;
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const today = new Date().toISOString().slice(0, 10);
  const reportBody = (extra: Record<string, unknown> = {}) => ({
    kind: 'lost',
    species: 'dog',
    petName: 'Tobby',
    description: 'Criollo café, collar rojo, muy asustado con la pólvora.',
    privateDetail: 'Tiene una cicatriz en la oreja izquierda',
    department: 'Antioquia',
    city,
    neighborhood: 'Laureles',
    happenedOn: today,
    contactName: 'Camila',
    contactPhone: phone,
    consent: true,
    ...extra,
  });

  let owner: Actor;
  let neighbor: Actor;
  let platformAdmin: Actor;
  let reportId = '';
  let photoRef = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    owner = await registerPerson('owner', 'Camila Rojas Pérez');
    neighbor = await registerPerson('neighbor', 'Andrés Gómez');
    platformAdmin = await orgActorWithRoles('mod', ['platform_admin']);
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app?.close();
  });

  it('the public list needs no session; publishing, contact and flagging do (401)', async () => {
    await request(server).get('/public/lost-found').expect(200);
    await request(server).post('/lost-found').send(reportBody()).expect(401);
    await request(server).get('/lost-found/mine').expect(401);
    await request(server).get(`/lost-found/${randomUUID()}/contact`).expect(401);
    await request(server)
      .post(`/lost-found/${randomUUID()}/flag`)
      .send({ reason: 'scam' })
      .expect(401);
  });

  it('rejects unknown keys (status, reward), a missing consent and a future date (400)', async () => {
    for (const extra of [
      { status: 'reunited' },
      { reward: 500000 },
      { expiresAt: '2030-01-01T00:00:00Z' },
      { consent: false },
      { happenedOn: '2999-01-01' },
      { contactPhone: 'llámame' },
    ]) {
      await request(server)
        .post('/lost-found')
        .set(auth(owner.token))
        .send(reportBody(extra))
        .expect(400);
    }
  });

  it('a photo upload strips the GPS/EXIF metadata; a non-image is refused', async () => {
    await request(server)
      .post('/lost-found/photos')
      .set(auth(owner.token))
      .attach('file', Buffer.from('<svg onload="alert(1)"/>'), {
        filename: 'x.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);

    const res = await request(server)
      .post('/lost-found/photos')
      .set(auth(owner.token))
      .attach('file', JPEG_WITH_GPS, { filename: 'tobby.jpg', contentType: 'image/jpeg' })
      .expect(201);
    photoRef = res.body.storageRef;
    expect(photoRef.startsWith(`public/${owner.orgId}/`)).toBe(true);

    const served = await request(server)
      .get(`/storage/public?key=${encodeURIComponent(photoRef)}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const bytes = served.body as Buffer;
    expect(bytes.includes('SecretPhoneMaker')).toBe(false);
    expect(bytes.includes('Exif')).toBe(false);
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  });

  it('a person publishes: it is public at once, with first name only and NO phone or private detail', async () => {
    const res = await request(server)
      .post('/lost-found')
      .set(auth(owner.token))
      .send(reportBody({ photoRefs: [photoRef] }))
      .expect(201);
    reportId = res.body.id;
    expect(res.body).toMatchObject({
      status: 'active',
      organizationId: owner.orgId,
      contactPhone: phone,
      privateDetail: 'Tiene una cicatriz en la oreja izquierda',
      flagCount: 0,
    });
    const days = (Date.parse(res.body.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);

    const page = await request(server)
      .get(`/public/lost-found?city=${encodeURIComponent(city)}&kind=lost`)
      .expect(200);
    expect(page.body.items.map((i: { id: string }) => i.id)).toEqual([reportId]);
    const detail = await request(server).get(`/public/lost-found/${reportId}`).expect(200);
    expect(detail.body).toMatchObject({
      status: 'active',
      neighborhood: 'Laureles',
      publisher: { type: 'person', name: 'Camila' },
    });
    expect(detail.body.photos).toHaveLength(1);
    for (const body of [JSON.stringify(page.body), JSON.stringify(detail.body)]) {
      expect(body).not.toContain('311 555');
      expect(body).not.toContain('cicatriz');
      expect(body).not.toContain('Rojas');
    }

    const found = await request(server)
      .get(`/public/lost-found?city=${encodeURIComponent(city)}&kind=found`)
      .expect(200);
    expect(found.body.items).toHaveLength(0);
  });

  it('only a signed-in account sees the phone, and every view is audited in the publisher tenant', async () => {
    const res = await request(server)
      .get(`/lost-found/${reportId}/contact`)
      .set(auth(neighbor.token))
      .expect(200);
    expect(res.body).toEqual({ contactName: 'Camila', contactPhone: phone });

    const logs = await admin.auditLog.findMany({
      where: { organizationId: owner.orgId, action: 'lost_found_report.contact_viewed' },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUserId: neighbor.userId, entityId: reportId });
    expect(JSON.stringify(logs[0].metadata)).not.toContain('311');
  });

  it('photos must be the publisher own public uploads', async () => {
    const foreign = `public/${neighbor.orgId}/${randomUUID()}-x.jpg`;
    await request(server)
      .post('/lost-found')
      .set(auth(owner.token))
      .send(reportBody({ photoRefs: [foreign] }))
      .expect(400);
    const privateRef = `private/${owner.orgId}/${randomUUID()}-x.jpg`;
    await request(server)
      .post('/lost-found')
      .set(auth(owner.token))
      .send(reportBody({ photoRefs: [privateRef] }))
      .expect(400);
  });

  it('a person has at most 3 active reports at once (409 on the 4th)', async () => {
    await request(server).post('/lost-found').set(auth(owner.token)).send(reportBody()).expect(201);
    await request(server).post('/lost-found').set(auth(owner.token)).send(reportBody()).expect(201);
    await request(server).post('/lost-found').set(auth(owner.token)).send(reportBody()).expect(409);
  });

  it('another tenant cannot act on the report (404) nor read it in its own list', async () => {
    await request(server)
      .patch(`/lost-found/${reportId}`)
      .set(auth(neighbor.token))
      .send({ action: 'close' })
      .expect(404);
    const mine = await request(server)
      .get('/lost-found/mine')
      .set(auth(neighbor.token))
      .expect(200);
    expect(mine.body).toHaveLength(0);
  });

  it('3 flags from different accounts hide the report until the platform restores it', async () => {
    await request(server)
      .post(`/lost-found/${reportId}/flag`)
      .set(auth(owner.token))
      .send({ reason: 'scam' })
      .expect(403);

    const first = await request(server)
      .post(`/lost-found/${reportId}/flag`)
      .set(auth(neighbor.token))
      .send({ reason: 'scam', note: 'Me pidieron un código por WhatsApp' })
      .expect(201);
    expect(first.body).toEqual({ flagCount: 1, hidden: false });
    await request(server)
      .post(`/lost-found/${reportId}/flag`)
      .set(auth(neighbor.token))
      .send({ reason: 'fake' })
      .expect(409);

    const second = await registerPerson('flag2');
    const third = await registerPerson('flag3');
    await request(server)
      .post(`/lost-found/${reportId}/flag`)
      .set(auth(second.token))
      .send({ reason: 'fake' })
      .expect(201);
    const last = await request(server)
      .post(`/lost-found/${reportId}/flag`)
      .set(auth(third.token))
      .send({ reason: 'scam' })
      .expect(201);
    expect(last.body).toEqual({ flagCount: 3, hidden: true });

    await request(server).get(`/public/lost-found/${reportId}`).expect(404);
    await request(server)
      .get(`/lost-found/${reportId}/contact`)
      .set(auth(second.token))
      .expect(404);
    const mine = await request(server).get('/lost-found/mine').set(auth(owner.token)).expect(200);
    expect(mine.body.find((r: { id: string }) => r.id === reportId)).toMatchObject({
      status: 'hidden',
      flagCount: 3,
    });

    // Moderation: only the platform.
    await request(server).get('/platform/lost-found').set(auth(neighbor.token)).expect(403);
    const queue = await request(server)
      .get('/platform/lost-found')
      .set(auth(platformAdmin.token))
      .expect(200);
    const item = queue.body.items.find((i: { id: string }) => i.id === reportId);
    expect(item).toMatchObject({ moderationStatus: 'hidden', flagCount: 3 });
    expect([...item.flagReasons].sort()).toEqual(['fake', 'scam']);
    expect(JSON.stringify(queue.body)).not.toContain('311 555');

    await request(server)
      .patch(`/platform/lost-found/${reportId}/moderate`)
      .set(auth(platformAdmin.token))
      .send({ decision: 'hide' })
      .expect(400);
    const restored = await request(server)
      .patch(`/platform/lost-found/${reportId}/moderate`)
      .set(auth(platformAdmin.token))
      .send({ decision: 'restore' })
      .expect(200);
    expect(restored.body).toMatchObject({ moderationStatus: 'active', flagCount: 0 });
    await request(server).get(`/public/lost-found/${reportId}`).expect(200);

    const hidden = await request(server)
      .patch(`/platform/lost-found/${reportId}/moderate`)
      .set(auth(platformAdmin.token))
      .send({ decision: 'hide', reason: 'Pide dinero por adelantado' })
      .expect(200);
    expect(hidden.body).toMatchObject({ moderationStatus: 'hidden' });
    await request(server)
      .patch(`/platform/lost-found/${reportId}/moderate`)
      .set(auth(platformAdmin.token))
      .send({ decision: 'restore' })
      .expect(200);
  });

  it('"volvió a casa" deletes the phone, shows the happy ending and frees a slot', async () => {
    const res = await request(server)
      .patch(`/lost-found/${reportId}`)
      .set(auth(owner.token))
      .send({ action: 'reunited' })
      .expect(200);
    expect(res.body.status).toBe('reunited');
    expect(res.body.contactPhone).toBeUndefined();
    expect(res.body.closedAt).toBeDefined();

    const detail = await request(server).get(`/public/lost-found/${reportId}`).expect(200);
    expect(detail.body.status).toBe('reunited');
    await request(server)
      .get(`/lost-found/${reportId}/contact`)
      .set(auth(neighbor.token))
      .expect(404);
    const active = await request(server)
      .get(`/public/lost-found?city=${encodeURIComponent(city)}`)
      .expect(200);
    expect(active.body.items.map((i: { id: string }) => i.id)).not.toContain(reportId);
    const reunited = await request(server)
      .get(`/public/lost-found?city=${encodeURIComponent(city)}&reunited=true`)
      .expect(200);
    expect(reunited.body.items.map((i: { id: string }) => i.id)).toEqual([reportId]);

    // Ya no admite renovar ni volver a "volvió a casa"; sí cerrarlo.
    for (const action of ['renew', 'reunited']) {
      await request(server)
        .patch(`/lost-found/${reportId}`)
        .set(auth(owner.token))
        .send({ action })
        .expect(409);
    }
    const closed = await request(server)
      .patch(`/lost-found/${reportId}`)
      .set(auth(owner.token))
      .send({ action: 'close' })
      .expect(200);
    expect(closed.body.status).toBe('closed');
    await request(server).get(`/public/lost-found/${reportId}`).expect(404);

    // El cupo se liberó: vuelve a poder publicar.
    await request(server).post('/lost-found').set(auth(owner.token)).send(reportBody()).expect(201);
  });

  it('renewing extends an active report 30 more days (also after it expired)', async () => {
    const created = await request(server)
      .post('/lost-found')
      .set(auth(neighbor.token))
      .send(reportBody({ kind: 'found', petName: undefined }))
      .expect(201);
    await admin.lostFoundReport.update({
      where: { id: created.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await request(server).get(`/public/lost-found/${created.body.id}`).expect(404);
    const renewed = await request(server)
      .patch(`/lost-found/${created.body.id}`)
      .set(auth(neighbor.token))
      .send({ action: 'renew' })
      .expect(200);
    expect(Date.parse(renewed.body.expiresAt)).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    await request(server).get(`/public/lost-found/${created.body.id}`).expect(200);
  });

  it('organizations: Operator publishes, Volunteer does not; only an APPROVED one shows its name', async () => {
    const volunteer = await orgActorWithRoles('vol', ['volunteer']);
    await request(server)
      .post('/lost-found')
      .set(auth(volunteer.token))
      .send(reportBody({ kind: 'found' }))
      .expect(403);

    const orgName = `Fundación Huellitas ${randomUUID().slice(0, 6)}`;
    const operator = await orgActorWithRoles('op', ['operator'], orgName);
    const created = await request(server)
      .post('/lost-found')
      .set(auth(operator.token))
      .send(reportBody({ kind: 'found', petName: undefined }))
      .expect(201);

    const draft = await request(server).get(`/public/lost-found/${created.body.id}`).expect(200);
    expect(draft.body.publisher).toEqual({ type: 'organization', name: 'Una organización' });

    await approveTestOrganization(admin, operator.orgId);
    const slug = `huellitas-${randomUUID().slice(0, 8)}`;
    await admin.organizationProfile.upsert({
      where: { organizationId: operator.orgId },
      create: { organizationId: operator.orgId, slug },
      update: { slug },
    });
    const approved = await request(server).get(`/public/lost-found/${created.body.id}`).expect(200);
    expect(approved.body.publisher).toEqual({ type: 'organization', name: orgName, slug });
  });
});
