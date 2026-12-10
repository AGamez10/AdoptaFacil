import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FollowUpService } from '../src/modules/adoptions/followup.service';
import { STORAGE_PORT, type StoragePort } from '../src/core/storage/storage.port';
import { purgeOrganizations } from './support/cleanup';
import { completeTestContractData } from './support/contract-data';
import { completeTestProfile } from './support/profile';
import { approveTestOrganization } from './support/organization-status';
import { LEGAL_PERSON, LEGAL_ORG } from './support/legal';
import { VALID_ADOPTION_QUESTIONNAIRE } from './support/adoption-questionnaire';

/**
 * M04 post-adoption FOLLOW-UP (T-028c, RF12) end-to-end: from a SIGNED contract the
 * org schedules milestones; the adopter (cross-tenant Person) responds with answers
 * + a photo (fake StoragePort) and completes; the worker marks a past-due milestone
 * overdue and alerts (fake NotificationPort). Verifies role gating, adopter identity,
 * the trackingRef seam, audit (UTC) and cross-org isolation.
 */
describe('Adoption follow-up (M04: post-adoption tracking)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';
  const longMessage =
    'Tengo hogar y experiencia; deseo adoptar de forma responsable a este animal.';

  let refugeToken = '';
  let refugeOrgId = '';
  let personToken = '';
  let otherToken = '';
  let animalId = '';
  let requestId = '';
  let contractId = '';
  let futureMilestoneId = '';
  let overdueMilestoneId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const refuge = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Seguimiento',
        displayName: 'Owner Refugio',
        email: `t028c-refuge-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    refugeToken = refuge.body.tokens.accessToken;
    refugeOrgId = refuge.body.user.organizationId;
    await approveTestOrganization(admin, refugeOrgId);
    orgIds.push(refugeOrgId);

    const person = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Persona Adoptante',
        email: `t028c-p-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    personToken = person.body.tokens.accessToken;
    orgIds.push(person.body.user.organizationId);
    await completeTestProfile(admin, person.body.user.id);

    const other = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Otro Refugio',
        displayName: 'Owner Otro',
        email: `t028c-other-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    otherToken = other.body.tokens.accessToken;
    orgIds.push(other.body.user.organizationId);

    const animal = await request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        approximateAgeMonths: 12,
        name: 'Firulais',
        species: 'dog',
        sex: 'male',
        size: 'medium',
      })
      .expect(201);
    animalId = animal.body.id;

    // Firmar como representante (nuevo requerimiento T-028b) exige tener un
    // representante legal ya registrado en la organización.
    await request(server)
      .post('/org/legal-representative')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        role: 'legal_representative',
        fullName: 'Representante Refugio',
        documentType: 'cedula_ciudadania',
        documentNumber: '987654321',
        position: 'Representante legal',
        signatureBase64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        signatureContentType: 'image/png',
      })
      .expect(201);

    const req = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        animalId,
        organizationId: refugeOrgId,
        animalSnapshot: { animalId, name: 'Firulais', species: 'dog' },
        applicant: { fullName: 'Persona Adoptante', email: 'adoptante@test.local' },
        message: longMessage,
        questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
      })
      .expect(201);
    requestId = req.body.id;

    for (const targetStatus of ['in_review', 'approved']) {
      await request(server)
        .post(`/adoptions/${requestId}/transitions`)
        .set('Authorization', `Bearer ${refugeToken}`)
        .send({ targetStatus })
        .expect(201);
    }

    // Generate + fully sign the contract (T-028b) so follow-up is enabled.
    const contract = await request(server)
      .post('/adoptions/contracts')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ requestId })
      .expect(201);
    contractId = contract.body.id;
    const orgSignerId = contract.body.signers.find(
      (s: { role: string }) => s.role === 'organization_representative',
    ).id;
    const adopterSignerId = contract.body.signers.find(
      (s: { role: string }) => s.role === 'adopter',
    ).id;
    // El representante firma primero, en `draft` (reutiliza la firma ya
    // registrada arriba, no manda `signatureBase64`).
    await completeTestContractData(server, refugeToken, contractId);
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ signerId: orgSignerId })
      .expect(201);
    await request(server)
      .post(`/adoptions/contracts/${contractId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'pending_signatures' })
      .expect(201);
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        signerId: adopterSignerId,
        // Debe ser una imagen real: la API valida PNG/JPG por sus bytes.
        signatureBase64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        signatureContentType: 'image/png',
      })
      .expect(201);
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app.close();
  });

  it('lets an org role schedule milestones on a signed contract and materializes trackingRef', async () => {
    const future = await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        contractId,
        title: 'Visita a los 30 días',
        dueAt: '2030-01-01T00:00:00.000Z',
        questionnaire: [{ prompt: '¿Cómo está el animal?', kind: 'text', required: true }],
      })
      .expect(201);
    expect(future.body.status).toBe('scheduled');
    expect(future.body.questionnaire[0].id).toBeTruthy();
    futureMilestoneId = future.body.id;

    // Un hito nuevo nunca se programa en el pasado (ni en un día inexistente)…
    const past = await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ contractId, title: 'Chequeo inicial', dueAt: '2020-01-01T00:00:00.000Z' })
      .expect(400);
    expect(JSON.stringify(past.body.message)).toMatch(/no puede ser anterior a hoy/);
    await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ contractId, title: 'Chequeo inicial', dueAt: '2027-02-29T00:00:00.000Z' })
      .expect(400);

    // …así que el hito vencido se programa hoy y el tiempo "pasa" en la base.
    const overdue = await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ contractId, title: 'Chequeo inicial', dueAt: new Date().toISOString() })
      .expect(201);
    overdueMilestoneId = overdue.body.id;
    await admin.adoptionFollowUpMilestone.update({
      where: { id: overdueMilestoneId },
      data: { dueAt: new Date('2020-01-01T00:00:00.000Z') },
    });

    // The T-028a/b trackingRef seam is now materialized on the request.
    const kanban = await request(server)
      .get('/adoptions')
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const mine = kanban.body.find((r: { id: string }) => r.id === requestId);
    expect(mine.trackingRef).toBe(contractId);
  });

  it('denies scheduling to a person without an org role (deny-by-default, 403)', async () => {
    await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${personToken}`)
      .send({ contractId, title: 'No permitido', dueAt: '2030-06-01T00:00:00.000Z' })
      .expect(403);
  });

  it('lets the adopter list and respond THEIR milestone with answers + a photo (StoragePort)', async () => {
    const mine = await request(server)
      .get('/adoptions/followups/mine')
      .set('Authorization', `Bearer ${personToken}`)
      .expect(200);
    expect(mine.body.some((m: { id: string }) => m.id === futureMilestoneId)).toBe(true);

    const submitted = await request(server)
      .post(`/adoptions/followups/${futureMilestoneId}/submit`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        answers: { estado: 'saludable y feliz' },
        photoFilename: 'perro.jpg',
        complete: true,
      })
      .expect(201);
    expect(submitted.body.status).toBe('completed');

    // S1-04: the evidence photo must resolve through the GET-able storage
    // route (`resolvePublicUrl`), never the PUT-only upload target that
    // `createUploadTarget().url` returns.
    const withEvidence = await request(server)
      .get(`/adoptions/followups/by-contract/${contractId}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const milestone = withEvidence.body.find((m: { id: string }) => m.id === futureMilestoneId);
    const photoEvidence = milestone.evidence.find((e: { kind: string }) => e.kind === 'photo');
    const storage = app.get<StoragePort>(STORAGE_PORT);
    expect(photoEvidence.photoUrl).toBe(storage.resolvePublicUrl(photoEvidence.storageRef));
  });

  it("forbids a person from responding someone else's milestone (identity gate, 404)", async () => {
    // The other org's owner is not the adopter → the SECURITY DEFINER read finds nothing.
    await request(server)
      .post(`/adoptions/followups/${overdueMilestoneId}/submit`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ answers: { x: 1 } })
      .expect(404);
  });

  it('lets the adopter upload the photo bytes with the response (multipart, private, identity-gated)', async () => {
    const scheduled = await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ contractId, title: 'Foto del primer mes', dueAt: '2030-07-01T00:00:00.000Z' })
      .expect(201);
    const milestoneId: string = scheduled.body.id;
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );

    // Someone who is not the adopter cannot attach evidence (404, nothing stored).
    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${otherToken}`)
      .attach('file', png, { filename: 'casa.png', contentType: 'image/png' })
      .expect(404);

    // Only images are accepted.
    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .attach('file', Buffer.from('hola'), { filename: 'nota.txt', contentType: 'text/plain' })
      .expect(400);

    // Unknown multipart fields are rejected like in the JSON endpoint.
    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .field('organizationId', refugeOrgId)
      .attach('file', png, { filename: 'casa.png', contentType: 'image/png' })
      .expect(400);

    const submitted = await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .field('answers', JSON.stringify({ estado: 'come bien' }))
      .field('complete', 'true')
      .attach('file', png, { filename: 'casa.png', contentType: 'image/png' })
      .expect(201);
    expect(submitted.body.status).toBe('completed');

    const listed = await request(server)
      .get(`/adoptions/followups/by-contract/${contractId}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const milestone = listed.body.find((m: { id: string }) => m.id === milestoneId);
    const photo = milestone.evidence.find((e: { kind: string }) => e.kind === 'photo');
    expect(photo.storageRef.startsWith(`private/${refugeOrgId}/`)).toBe(true);
    expect(photo.photoUrl).toBe(
      app.get<StoragePort>(STORAGE_PORT).resolvePublicUrl(photo.storageRef),
    );

    // The bytes really exist and are served only behind auth to the owning org.
    const downloaded = await request(server)
      .get(`/storage/private?key=${encodeURIComponent(photo.storageRef)}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    // Stored re-encoded without metadata (run-6 R6-05): same 1×1 PNG image.
    const stored = Buffer.from(downloaded.body);
    expect(stored.subarray(0, 8).equals(png.subarray(0, 8))).toBe(true);
    expect(await sharp(stored).metadata()).toMatchObject({ format: 'png', width: 1, height: 1 });
    await request(server)
      .get(`/storage/public?key=${encodeURIComponent(photo.storageRef)}`)
      .expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));

    // A completed milestone no longer accepts evidence.
    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .attach('file', png, { filename: 'casa.png', contentType: 'image/png' })
      .expect(409);
  });

  it('accepts a phone video of up to 30 seconds as evidence and refuses a longer one', async () => {
    const scheduled = await request(server)
      .post('/adoptions/followups')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ contractId, title: 'Video del segundo mes', dueAt: '2030-08-01T00:00:00.000Z' })
      .expect(201);
    const milestoneId: string = scheduled.body.id;

    // MP4 mínimo: ftyp + moov/mvhd (versión 0) con la duración en segundos.
    const box = (type: string, payload: Buffer) => {
      const header = Buffer.alloc(8);
      header.writeUInt32BE(payload.length + 8, 0);
      header.write(type, 4, 'latin1');
      return Buffer.concat([header, payload]);
    };
    // `brand` 'qt  ' es un MOV de iPhone: el tipo servido sale de esos bytes.
    const mp4 = (seconds: number, brand = 'isom') => {
      const mvhd = Buffer.alloc(100);
      mvhd.writeUInt32BE(1000, 12);
      mvhd.writeUInt32BE(seconds * 1000, 16);
      return Buffer.concat([
        box('ftyp', Buffer.from(`${brand}0000${brand}mp41`, 'latin1')),
        box('moov', box('mvhd', mvhd)),
        box('mdat', Buffer.alloc(256)),
      ]);
    };

    const tooLong = await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .attach('file', mp4(45), { filename: 'paseo.mp4', contentType: 'video/mp4' })
      .expect(400);
    expect(tooLong.body.message).toMatch(/30 s/);

    // Un archivo que dice ser video pero no lo es no pasa.
    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .attach('file', Buffer.from('no soy un video'), {
        filename: 'falso.mov',
        contentType: 'video/quicktime',
      })
      .expect(400);

    await request(server)
      .post(`/adoptions/followups/${milestoneId}/photo`)
      .set('Authorization', `Bearer ${personToken}`)
      .field('complete', 'true')
      .attach('file', mp4(28, 'qt  '), { filename: 'paseo.mov', contentType: 'video/quicktime' })
      .expect(201);

    const listed = await request(server)
      .get(`/adoptions/followups/by-contract/${contractId}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const milestone = listed.body.find((m: { id: string }) => m.id === milestoneId);
    const video = milestone.evidence.find((e: { kind: string }) => e.kind === 'video');
    expect(video.storageRef.startsWith(`private/${refugeOrgId}/`)).toBe(true);
    const downloaded = await request(server)
      .get(`/storage/private?key=${encodeURIComponent(video.storageRef)}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    expect(downloaded.headers['content-type']).toMatch(/video\/quicktime/);
  });

  it('marks a past-due milestone overdue and alerts via the worker scan (audited, UTC)', async () => {
    const service = app.get(FollowUpService);
    const overdue = await service.runOverdueScan();
    expect(overdue.some((m) => m.id === overdueMilestoneId)).toBe(true);

    const events = await admin.auditLog.findMany({
      where: { entityId: overdueMilestoneId, entityType: 'adoption_followup_milestone' },
    });
    const actions = events.map((e) => e.action);
    expect(actions).toContain('adoption.followup.overdue');
    expect(actions).toContain('adoption.followup.alert_sent');
    expect(events.every((e) => !Number.isNaN(e.createdAt.getTime()))).toBe(true);
  });

  it('never exposes the follow-up to another organization (RLS + gating)', async () => {
    const otherView = await request(server)
      .get(`/adoptions/followups/by-contract/${contractId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(otherView.body).toHaveLength(0);
  });
});
