import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { computeBreakdown, FakePaymentAdapter } from '@adoptafacil/contracts';
import { AppModule } from '../src/app.module';
import { PAYMENT_PORT } from '../src/core/payments/payment.port';
import { purgeOrganizations } from './support/cleanup';
import { completeTestProfile } from './support/profile';
import { approveTestOrganization, formalizeTestOrganization } from './support/organization-status';
import { LEGAL_PERSON, LEGAL_ORG } from './support/legal';
import { VALID_ADOPTION_QUESTIONNAIRE } from './support/adoption-questionnaire';

/**
 * S2-08 (M13) minimal organization summary: GET /org/summary aggregates
 * counts/totals that already exist elsewhere (animals, adoption requests,
 * sponsorships, documents, formalization, donations) into one response.
 * Verifies EXACT numbers against known seed data (not just a 200), tenant
 * isolation, and RBAC deny-by-default.
 */
describe('Organization summary (S2-08, M13)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';

  interface Actor {
    token: string;
    orgId: string;
    userId: string;
  }

  async function registerOrg(name: string): Promise<Actor> {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: name,
        displayName: 'Owner',
        email: `s208-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    orgIds.push(res.body.user.organizationId);
    await approveTestOrganization(admin, res.body.user.organizationId);
    return {
      token: res.body.tokens.accessToken,
      orgId: res.body.user.organizationId,
      userId: res.body.user.id,
    };
  }

  /** Register an org, then set the user's roles EXACTLY to `roles` (superuser) —
   *  same helper as `documents.integration-spec.ts`, needed for a platform_admin. */
  async function actorWithRoles(roles: string[]): Promise<Actor> {
    const actor = await registerOrg('Platform actor');
    await admin.userRole.deleteMany({ where: { userId: actor.userId } });
    for (const role of roles) {
      await admin.userRole.create({
        data: { organizationId: actor.orgId, userId: actor.userId, role },
      });
    }
    return actor;
  }

  async function registerPerson(tag: string): Promise<string> {
    const res = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: tag,
        email: `s208-${tag}-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    orgIds.push(res.body.user.organizationId);
    await completeTestProfile(admin, res.body.user.id);
    return res.body.tokens.accessToken;
  }

  const createAnimal = (token: string, body: Record<string, unknown>) =>
    request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${token}`)
      .send({ approximateAgeMonths: 12, species: 'dog', sex: 'unknown', size: 'medium', ...body });

  const upload = (token: string, type: string, expiresAt?: string) =>
    request(server)
      .post('/org/documents')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type,
        filename: 'doc.pdf',
        contentType: 'application/pdf',
        ...(expiresAt ? { expiresAt } : {}),
      });

  const decide = (token: string, id: string, decision: string, note?: string) =>
    request(server)
      .post(`/platform/documents/${id}/decision`)
      .set('Authorization', `Bearer ${token}`)
      .send({ decision, ...(note ? { note } : {}) });

  let owner: Actor;
  let orgB: Actor;
  let readOnlyAuditor: Actor;
  let platformAdmin: Actor;
  let personA: string;
  let requestAnimalId = '';
  let net1 = 0;
  let net2 = 0;

  beforeAll(async () => {
    // Requerimiento #17: `POST /sponsorships` now charges a real collection —
    // overridden here so this file's `.env` (a real `PAYMENT_DRIVER`)
    // doesn't force a gateway checkout just to subscribe a fixture sponsorship
    // (this file never asserts anything payment-specific; only the
    // sponsorship/donation-amount test files above own that coverage).
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PORT)
      .useValue(new FakePaymentAdapter())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    owner = await registerOrg('Refugio S2-08');
    orgB = await registerOrg('Refugio B (aislamiento)');
    // The RolesGuard denies by ROLE before any org-scoping matters, so this
    // auditor doesn't need to share `owner`'s org for the deny-by-default test.
    readOnlyAuditor = await actorWithRoles(['read_only_auditor']);
    platformAdmin = await actorWithRoles(['owner', 'platform_admin']);
    personA = await registerPerson('donante');

    // --- animalsActive: 2 available/active (+3 in_process below), 1 adopted, 1 deactivated
    await createAnimal(owner.token, { name: 'Activo1' }).expect(201);
    await createAnimal(owner.token, { name: 'Activo2' }).expect(201);
    await createAnimal(owner.token, { name: 'Adoptado', status: 'adopted' }).expect(201);
    const inactive = await createAnimal(owner.token, { name: 'Inactivo' }).expect(201);
    await request(server)
      .post(`/animals/${inactive.body.id}/deactivate`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(201);

    // --- adoptionRequestsPending: 'new' + 'in_review' count; 'rejected' doesn't -
    // P0-3: solo se postula a un animal disponible; pasa a `in_process`
    // después (abajo), como cuando la organización ya está evaluando.
    const forRequests = await createAnimal(owner.token, {
      name: 'ParaSolicitudes',
    }).expect(201);
    requestAnimalId = forRequests.body.id;
    const reqBody = (animalId: string) => ({
      animalId,
      organizationId: owner.orgId,
      animalSnapshot: { animalId, name: 'ParaSolicitudes', species: 'dog' },
      applicant: { fullName: 'Solicitante', email: 'solicitante@test.local' },
      message: 'Quiero adoptar a este animal, tengo espacio y experiencia previa con perros.',
      questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
    });
    const req1 = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personA}`)
      .send(reqBody(requestAnimalId))
      .expect(201);
    expect(req1.body.status).toBe('new'); // stays 'new' — counts.

    const animal2 = await createAnimal(owner.token, {
      name: 'ParaSolicitudes2',
    }).expect(201);
    const personB = await registerPerson('solicitante2');
    const req2 = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personB}`)
      .send(reqBody(animal2.body.id))
      .expect(201);
    await request(server)
      .post(`/adoptions/${req2.body.id}/transitions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ targetStatus: 'in_review' })
      .expect(201); // now 'in_review' — counts.

    const animal3 = await createAnimal(owner.token, {
      name: 'ParaSolicitudes3',
    }).expect(201);
    const personC = await registerPerson('solicitante3');
    const req3 = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personC}`)
      .send(reqBody(animal3.body.id))
      .expect(201);
    await request(server)
      .post(`/adoptions/${req3.body.id}/transitions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ targetStatus: 'in_review' })
      .expect(201);
    await request(server)
      .post(`/adoptions/${req3.body.id}/transitions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ targetStatus: 'rejected', reason: 'No cumple requisitos' })
      .expect(201); // terminal — does NOT count.
    await admin.animal.updateMany({
      where: { id: { in: [requestAnimalId, animal2.body.id, animal3.body.id] } },
      data: { status: 'in_process' },
    });

    // --- sponsorshipsActive: 1 active, 1 suspended (excluded) ------------------
    // Solo organizaciones formalizadas cobran (donaciones y, desde run-final M1,
    // también apadrinamientos): se formaliza mientras dura el cobro.
    await formalizeTestOrganization(admin, owner.orgId, 'formalizada');
    const plan1 = await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        animalId: requestAnimalId,
        name: 'Plan activo',
        amount: 20_000,
        periodicity: 'monthly',
      })
      .expect(201);
    await request(server)
      .post('/sponsorships')
      .set('Authorization', `Bearer ${personA}`)
      .send({ planId: plan1.body.id })
      .expect(201);

    const plan2 = await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        animalId: animal2.body.id,
        name: 'Plan suspendido',
        amount: 15_000,
        periodicity: 'monthly',
      })
      .expect(201);
    const sponsorship2 = await request(server)
      .post('/sponsorships')
      .set('Authorization', `Bearer ${personB}`)
      .send({ planId: plan2.body.id })
      .expect(201);
    await request(server)
      .post(`/sponsorships/${sponsorship2.body.id}/suspend`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    // --- documentsExpiringSoon / documentsRejected ------------------------------
    const soon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(); // within default 30-day window
    const far = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000).toISOString(); // outside the window

    const docExpiringSoon = await upload(owner.token, 'rut', soon).expect(201);
    await decide(platformAdmin.token, docExpiringSoon.body.document.id, 'approve').expect(201);

    const docFarAway = await upload(
      owner.token,
      'existence_representation_certificate',
      far,
    ).expect(201);
    await decide(platformAdmin.token, docFarAway.body.document.id, 'approve').expect(201);

    const docRejected = await upload(owner.token, 'legal_representative_id').expect(201);
    await decide(platformAdmin.token, docRejected.body.document.id, 'reject', 'Ilegible').expect(
      201,
    );

    await upload(owner.token, 'other').expect(201); // stays 'pending' — counts toward neither.

    // --- donationsReceivedTotal: 2 approved (org-mode + donor-mode), 1 pending --
    const orgModeKey = `s208-org-${randomUUID()}`;
    const donation1 = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personA}`)
      .send({
        organizationId: owner.orgId,
        intendedAmount: 50_000,
        idempotencyKey: orgModeKey,
      })
      .expect(201);
    net1 = computeBreakdown(50_000).net;
    await request(server)
      .post('/donations/webhook')
      .set('x-signature', 'fake-sig')
      .send({
        collectionId: donation1.body.collectionId,
        status: 'approved',
        eventId: `s208-evt-1-${randomUUID()}`,
      })
      .expect(200);

    const donorModeKey = `s208-donor-${randomUUID()}`;
    const donation2 = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personA}`)
      .send({
        organizationId: owner.orgId,
        intendedAmount: 30_000,
        idempotencyKey: donorModeKey,
      })
      .expect(201);
    net2 = computeBreakdown(30_000).net;
    await request(server)
      .post('/donations/webhook')
      .set('x-signature', 'fake-sig')
      .send({
        collectionId: donation2.body.collectionId,
        status: 'approved',
        eventId: `s208-evt-2-${randomUUID()}`,
      })
      .expect(200);

    // The 2nd one went to a CAMPAIGN: it is still money the organization
    // received, so it counts in the total (the Inicio showed $0 before).
    await admin.donation.updateMany({
      where: { organizationId: owner.orgId, idempotencyKey: donorModeKey },
      data: { conceptKind: 'campaign' },
    });

    // A 3rd donation left PENDING (no webhook) — must NOT count.
    await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personA}`)
      .send({
        organizationId: owner.orgId,
        intendedAmount: 99_000,
        idempotencyKey: `s208-pending-${randomUUID()}`,
      })
      .expect(201);
    await formalizeTestOrganization(admin, owner.orgId, 'informal');
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app?.close();
  });

  it('returns every exact count/total for the authenticated org (Owner)', async () => {
    const res = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    // 2 available + 3 in process (the ones with requests): both are shown to
    // the public, so both count. Adopted and deactivated ones don't.
    expect(res.body.animalsActive).toBe(5);
    expect(res.body.adoptionRequestsPending).toBe(2); // 'new' + 'in_review', not 'rejected'
    expect(res.body.adoptionRequestsNew).toBe(1); // only the one nobody opened yet
    expect(res.body.sponsorshipsActive).toBe(1); // not the suspended one
    expect(res.body.documentsExpiringSoon).toBe(1); // only the near-expiry Approved one
    expect(res.body.documentsRejected).toBe(1);
    expect(res.body.donationsReceivedTotal).toBe(net1 + net2); // org + campaign, not the pending one
    expect(res.body.formalizationLevel).toBe(2); // Rut + ExistenceCert approved, Informal blocks tier 3
    expect(res.body.formalizationPercent).toBe(0); // Informal = position 0 of 5
  });

  it('a rejected document stops counting once a newer version replaces it', async () => {
    await upload(owner.token, 'legal_representative_id').expect(201); // v2, pending
    const res = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(res.body.documentsRejected).toBe(0);
  });

  it('cross-checks donationsReceivedTotal against computeBreakdown — the single source of money math', async () => {
    // No pre-existing public display of an org-wide donation total exists yet
    // (verified during inventory: the public portal only has a typed placeholder
    // for "rendición de cuentas" — S2-08 closing report). This cross-check
    // instead verifies the summary's total against an INDEPENDENT computation
    // via `computeBreakdown`, the single source of truth this codebase already
    // uses for all money math (same helper `donations.integration-spec.ts` uses).
    const res = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    const expected = computeBreakdown(50_000).net + computeBreakdown(30_000).net;
    expect(res.body.donationsReceivedTotal).toBe(expected);
  });

  it('reports all-zero for an org with no data at all (never null, never an error)', async () => {
    const res = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${orgB.token}`)
      .expect(200);
    expect(res.body).toEqual({
      animalsActive: 0,
      adoptionRequestsPending: 0,
      adoptionRequestsNew: 0,
      sponsorshipsActive: 0,
      documentsExpiringSoon: 0,
      documentsRejected: 0,
      donationsReceivedTotal: 0,
      formalizationLevel: 0,
      formalizationPercent: 0,
      adoptionRequestsNewSince: null,
      documentsExpiringSoonSince: null,
      documentsRejectedSince: null,
    });
  });

  it('never mixes another organization’s numbers (tenant isolation)', async () => {
    const summaryB = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${orgB.token}`)
      .expect(200);
    expect(summaryB.body.animalsActive).toBe(0);
    expect(summaryB.body.donationsReceivedTotal).toBe(0);
  });

  it('deny-by-default: ReadOnlyAuditor and an unauthenticated caller are refused', async () => {
    await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${readOnlyAuditor.token}`)
      .expect(403);
    await request(server).get('/org/summary').expect(401);
  });
  it('Ola 3: lo atendido sale de los pendientes (reemplazo de documento y solicitud abierta)', async () => {
    // Reemplazo del documento rechazado y renovación del que está por vencer:
    // la versión nueva queda 'pending', y la anterior ya no cuenta.
    await upload(owner.token, 'legal_representative_id').expect(201);
    const renewal = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000).toISOString();
    await upload(owner.token, 'rut', renewal).expect(201);

    // La solicitud 'new' pasa a 'En evaluación'.
    const fresh = await admin.adoptionRequest.findFirst({
      where: { organizationId: owner.orgId, status: 'new' },
      select: { id: true },
    });
    expect(fresh).not.toBeNull();
    await request(server)
      .post(`/adoptions/${fresh!.id}/transitions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ targetStatus: 'in_review' })
      .expect(201);

    const res = await request(server)
      .get('/org/summary')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(res.body.documentsRejected).toBe(0);
    expect(res.body.documentsExpiringSoon).toBe(0);
    expect(res.body.adoptionRequestsNew).toBe(0);
    expect(res.body.adoptionRequestsPending).toBe(2); // sigue en evaluación
  });
});
