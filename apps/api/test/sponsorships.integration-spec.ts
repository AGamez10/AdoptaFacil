import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import {
  type CollectionResult,
  type CreateCollectionInput,
  FakePaymentAdapter,
  type PaymentStatus,
} from '@adoptafacil/contracts';
import { AppModule } from '../src/app.module';
import { PAYMENT_PORT } from '../src/core/payments/payment.port';
import { purgeOrganizations } from './support/cleanup';
import { approveTestOrganization, formalizeTestOrganization } from './support/organization-status';
import { completeTestProfile } from './support/profile';
import { LEGAL_PERSON, LEGAL_ORG } from './support/legal';

/**
 * Requerimiento #17: `subscribe()` now ALWAYS calls `PaymentPort.createCollection`
 * — this test file's app runs against `.env`'s real `PAYMENT_DRIVER` otherwise
 * (a real gateway driver needs the organization's connected account), so
 * every test here would 500 without this override. Overriding with a
 * controllable `FakePaymentAdapter` subclass keeps this file network-free/
 * deterministic (same reasoning the adapter's own doc comment gives) AND lets
 * the "declined" test flip the outcome without touching any other test.
 */
class ControllableFakePaymentAdapter extends FakePaymentAdapter {
  nextStatus: PaymentStatus = 'approved';

  override async createCollection(input: CreateCollectionInput): Promise<CollectionResult> {
    const result = await super.createCollection(input);
    return { ...result, status: this.nextStatus };
  }
}

/**
 * Sponsorships base end-to-end (RF17 · T-056): an org defines a plan for its
 * animal, a Person subscribes, the org suspends/reactivates it (state machine +
 * historial), plus the guardrails: money validation, RBAC deny-by-default, and
 * tenant isolation on the authenticated path. Requerimiento #17: subscribing
 * also charges a real collection immediately (own describe block below, using
 * the SAME app — see `ControllableFakePaymentAdapter` above).
 */
describe('Sponsorships base (RF17 · T-056)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';
  const paymentPort = new ControllableFakePaymentAdapter();

  let tokenA = '';
  let tokenB = '';
  let personToken = '';
  let personBToken = '';
  let animalId = '';
  let planId = '';

  async function registerOrg(tag: string): Promise<{ token: string; orgId: string }> {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: `Refugio ${tag}`,
        displayName: `Owner ${tag}`,
        email: `t056-${tag}-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    // Run-final M1: only an approved, formalized organization collects.
    await approveTestOrganization(admin, res.body.user.organizationId);
    await formalizeTestOrganization(admin, res.body.user.organizationId);
    return { token: res.body.tokens.accessToken, orgId: res.body.user.organizationId };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PORT)
      .useValue(paymentPort)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const a = await registerOrg('a');
    tokenA = a.token;
    orgIds.push(a.orgId);
    const b = await registerOrg('b');
    tokenB = b.token;
    orgIds.push(b.orgId);

    const person = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Padrino',
        email: `t056-p-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    personToken = person.body.tokens.accessToken;
    orgIds.push(person.body.user.organizationId);
    await completeTestProfile(admin, person.body.user.id);

    const personB = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Padrino B',
        email: `t056-pb-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    personBToken = personB.body.tokens.accessToken;
    orgIds.push(personB.body.user.organizationId);
    await completeTestProfile(admin, personB.body.user.id);

    const animal = await request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        approximateAgeMonths: 12,
        name: 'Firu',
        species: 'dog',
        sex: 'unknown',
        size: 'medium',
      })
      .expect(201);
    animalId = animal.body.id;
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app?.close();
  });

  afterEach(() => {
    paymentPort.nextStatus = 'approved';
  });

  it('Owner creates a plan for its OWN animal (integer COP, monthly)', async () => {
    const res = await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ animalId, name: 'Padrinazgo mensual', amount: 30_000, periodicity: 'monthly' })
      .expect(201);
    expect(res.body.amount).toBe(30_000);
    expect(res.body.isActive).toBe(true);
    planId = res.body.id;
  });

  it('rejects a non-integer / non-positive amount (400)', async () => {
    await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ animalId, name: 'X', amount: 100.5, periodicity: 'monthly' })
      .expect(400);
    await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ animalId, name: 'X', amount: -1, periodicity: 'monthly' })
      .expect(400);
  });

  it('deny-by-default: a Person (no org roles anywhere) cannot create a plan (403)', async () => {
    await request(server)
      .post('/sponsorship-plans')
      .set('Authorization', `Bearer ${personToken}`)
      .send({ animalId, name: 'X', amount: 1000, periodicity: 'monthly' })
      .expect(403);
  });

  let sponsorshipId = '';

  it('a Person subscribes to the plan → sponsorship created ACTIVE, audited, with the sponsor name snapshotted (T-057)', async () => {
    const res = await request(server)
      .post('/sponsorships')
      .set('Authorization', `Bearer ${personToken}`)
      .send({ planId })
      .expect(201);
    expect(res.body.status).toBe('active');
    expect(res.body.planId).toBe(planId);
    expect(res.body.animalId).toBe(animalId);
    // Snapshotted from `users.display_name` at subscribe time (registered as
    // "Padrino" above) — the org's own view needs a human name; sponsorUserId
    // alone is opaque and the sponsor is never a member of this org.
    expect(res.body.sponsorName).toBe('Padrino');
    sponsorshipId = res.body.id;

    const audited = await admin.auditLog.findMany({
      where: { action: 'sponsorship.created', entityId: sponsorshipId },
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
  });

  it('GET /sponsorships (org-facing list) also includes the snapshotted sponsor name', async () => {
    const res = await request(server)
      .get('/sponsorships')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const row = res.body.items.find((s: { id: string }) => s.id === sponsorshipId);
    expect(row).toBeDefined();
    expect(row.sponsorName).toBe('Padrino');
  });

  it('GET /sponsorships/mine (S2-03): the sponsor sees their own subscription, enriched with names', async () => {
    const res = await request(server)
      .get('/sponsorships/mine')
      .set('Authorization', `Bearer ${personToken}`)
      .expect(200);
    const mine = res.body.find((s: { id: string }) => s.id === sponsorshipId);
    expect(mine).toBeDefined();
    expect(mine.status).toBe('active');
    expect(mine.organizationName).toBe('Refugio a');
    expect(mine.planName).toBe('Padrinazgo mensual');
    expect(mine.planAmount).toBe(30_000);
    expect(mine.animalName).toBe('Firu');
  });

  it("GET /sponsorships/mine: no @Roles gate, but identity-scoped — a padrino with no subscriptions gets [] (never sees another sponsor's)", async () => {
    const res = await request(server)
      .get('/sponsorships/mine')
      .set('Authorization', `Bearer ${personBToken}`)
      .expect(200);
    expect(res.body).toEqual([]);
  });

  it('404 subscribing to an unknown/archived plan', async () => {
    await request(server)
      .post('/sponsorships')
      .set('Authorization', `Bearer ${personToken}`)
      .send({ planId: randomUUID() })
      .expect(404);
  });

  it('Owner suspends then reactivates → status changes, history records actor + timestamps', async () => {
    const suspended = await request(server)
      .post(`/sponsorships/${sponsorshipId}/suspend`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'pausa temporal' })
      .expect(200);
    expect(suspended.body.status).toBe('suspended');
    expect(suspended.body.suspendedAt).toEqual(expect.any(String));

    const reactivated = await request(server)
      .post(`/sponsorships/${sponsorshipId}/reactivate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({})
      .expect(200);
    expect(reactivated.body.status).toBe('active');

    const history = await request(server)
      .get(`/sponsorships/${sponsorshipId}/history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(history.body.length).toBeGreaterThanOrEqual(3); // created, suspended, reactivated
    const bySuspend = history.body.find((h: { toStatus: string }) => h.toStatus === 'suspended');
    expect(bySuspend.reason).toBe('pausa temporal');
    expect(bySuspend.actorUserId).toEqual(expect.any(String));
    expect(bySuspend.createdAt).toEqual(expect.any(String));
  });

  it('rejects an invalid transition (reactivate an already-active sponsorship)', async () => {
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/reactivate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({})
      .expect(400);
  });

  it('requerimiento #19: cancelling without a reason is rejected (reason is mandatory, unlike suspend/reactivate)', async () => {
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/cancel`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({})
      .expect(400);
  });

  it('rejects reactivating a CANCELLED sponsorship (terminal state), and the cancel reason is recorded in history', async () => {
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/cancel`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Prueba de cancelación' })
      .expect(200);
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/reactivate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({})
      .expect(400);

    const history = await request(server)
      .get(`/sponsorships/${sponsorshipId}/history`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const byCancel = history.body.find((h: { toStatus: string }) => h.toStatus === 'cancelled');
    expect(byCancel.reason).toBe('Prueba de cancelación');
  });

  it('GET /sponsorships/mine reflects lifecycle changes (now cancelled), not a stale snapshot', async () => {
    const res = await request(server)
      .get('/sponsorships/mine')
      .set('Authorization', `Bearer ${personToken}`)
      .expect(200);
    const mine = res.body.find((s: { id: string }) => s.id === sponsorshipId);
    expect(mine.status).toBe('cancelled');
  });

  it('deny-by-default: a Person cannot suspend a sponsorship (403)', async () => {
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/suspend`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({})
      .expect(403);
  });

  it("tenant isolation: Org B cannot see/manage Org A's plan or sponsorship (404)", async () => {
    await request(server)
      .get(`/sponsorship-plans/${planId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(server)
      .get(`/sponsorships/${sponsorshipId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(server)
      .post(`/sponsorships/${sponsorshipId}/suspend`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({})
      .expect(404);
  });

  it('the optional public summary exposes plans + sponsor COUNT (no PII), no session', async () => {
    const res = await request(server).get(`/public/sponsorships/animals/${animalId}`).expect(200);
    expect(res.body.animalId).toBe(animalId);
    expect(Array.isArray(res.body.activePlans)).toBe(true);
    expect(typeof res.body.activeSponsorCount).toBe('number');
    // No sponsor identity ever appears in the public payload.
    expect(JSON.stringify(res.body)).not.toContain('sponsorUserId');
  });

  describe('requerimiento #17: cobro inmediato al apadrinar', () => {
    it('approved: creates a PAID first payment+attempt, advances nextBillingAt, and returns firstPaymentStatus', async () => {
      const plan = await request(server)
        .post('/sponsorship-plans')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ animalId, name: 'Plan inmediato', amount: 45_000, periodicity: 'monthly' })
        .expect(201);

      const res = await request(server)
        .post('/sponsorships')
        .set('Authorization', `Bearer ${personToken}`)
        .send({ planId: plan.body.id })
        .expect(201);
      expect(res.body.status).toBe('active');
      expect(res.body.firstPaymentStatus).toBe('approved');

      const payments = await admin.sponsorshipPayment.findMany({
        where: { sponsorshipId: res.body.id },
        include: { attempts: true },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].status).toBe('paid');
      expect(payments[0].paidAt).not.toBeNull();
      expect(payments[0].attempts).toHaveLength(1);
      expect(payments[0].attempts[0].result).toBe('paid');
      expect(payments[0].attempts[0].collectionId).toEqual(expect.any(String));

      const sponsorshipRow = await admin.sponsorship.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      const expectedNextBillingMonth = (new Date().getUTCMonth() + 1) % 12;
      expect(sponsorshipRow.nextBillingAt.getUTCMonth()).toBe(expectedNextBillingMonth);
    });

    it('declined: cancels the just-created sponsorship, creates NO payment row, and rejects with 400', async () => {
      const plan = await request(server)
        .post('/sponsorship-plans')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ animalId, name: 'Plan rechazado', amount: 10_000, periodicity: 'monthly' })
        .expect(201);

      paymentPort.nextStatus = 'declined';
      const res = await request(server)
        .post('/sponsorships')
        .set('Authorization', `Bearer ${personToken}`)
        .send({ planId: plan.body.id })
        .expect(400);
      expect(res.body.message).toMatch(/rechazado/i);

      const createdRows = await admin.sponsorship.findMany({ where: { planId: plan.body.id } });
      expect(createdRows).toHaveLength(1);
      expect(createdRows[0].status).toBe('cancelled');

      const payments = await admin.sponsorshipPayment.findMany({
        where: { sponsorshipId: createdRows[0].id },
      });
      expect(payments).toHaveLength(0);

      const history = await admin.sponsorshipStatusHistory.findFirst({
        where: { sponsorshipId: createdRows[0].id, toStatus: 'cancelled' },
      });
      expect(history?.reason).toBe('Pago inicial rechazado.');
    });
  });

  describe('necesita apadrinamiento (monto sugerido editable por animal)', () => {
    let needyAnimalId = '';

    beforeAll(async () => {
      const animal = await request(server)
        .post('/animals')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          name: 'Canela',
          species: 'dog',
          sex: 'female',
          size: 'small',
          approximateAgeMonths: 24,
        })
        .expect(201);
      needyAnimalId = animal.body.id;
    });

    it('starts unmarked, with the 50.000 COP suggested amount echoed', async () => {
      const res = await request(server)
        .get(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(res.body).toMatchObject({
        animalId: needyAnimalId,
        needsSponsorship: false,
        plan: null,
        activeSponsorsCount: 0,
        suggestedAmount: 50_000,
      });
    });

    it('marking without an amount opens ONE active monthly plan at 50.000 COP, idempotently', async () => {
      const marks = await Promise.all(
        [1, 2, 3].map(() =>
          request(server)
            .put(`/sponsorship-plans/animal/${needyAnimalId}`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({})
            .expect(200),
        ),
      );
      for (const res of marks) {
        expect(res.body.needsSponsorship).toBe(true);
        expect(res.body.plan).toMatchObject({
          amount: 50_000,
          periodicity: 'monthly',
          isActive: true,
          name: 'Apadrinamiento mensual',
        });
      }
      const plans = await admin.sponsorshipPlan.findMany({ where: { animalId: needyAnimalId } });
      expect(plans).toHaveLength(1);

      const audit = await admin.auditLog.findFirst({
        where: { entityId: plans[0].id, action: 'sponsorship_plan.created' },
      });
      expect(audit).not.toBeNull();
    });

    it('editing the amount with no sponsors yet updates the same plan in place', async () => {
      const before = await admin.sponsorshipPlan.findFirstOrThrow({
        where: { animalId: needyAnimalId, isActive: true },
      });
      const res = await request(server)
        .put(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 60_000 })
        .expect(200);
      expect(res.body.plan.id).toBe(before.id);
      expect(res.body.plan.amount).toBe(60_000);
    });

    it('rejects invalid amounts (decimals, zero, absurd typos) with 400', async () => {
      for (const amount of [1000.5, 0, -5, 100_000_000]) {
        await request(server)
          .put(`/sponsorship-plans/animal/${needyAnimalId}`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ amount })
          .expect(400);
      }
    });

    it('with sponsors, a new amount applies ONLY to new sponsors: current ones keep their price', async () => {
      const settings = await request(server)
        .get(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      const firstPlanId = settings.body.plan.id as string;

      const sub = await request(server)
        .post('/sponsorships')
        .set('Authorization', `Bearer ${personBToken}`)
        .send({ planId: firstPlanId })
        .expect(201);

      // The generic PATCH refuses to re-price a plan that already has sponsors.
      await request(server)
        .patch(`/sponsorship-plans/${firstPlanId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 80_000 })
        .expect(409);

      const res = await request(server)
        .put(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 80_000 })
        .expect(200);
      expect(res.body.plan.id).not.toBe(firstPlanId);
      expect(res.body.plan.amount).toBe(80_000);
      expect(res.body.activeSponsorsCount).toBe(1);

      const oldPlan = await admin.sponsorshipPlan.findUniqueOrThrow({ where: { id: firstPlanId } });
      expect(oldPlan.isActive).toBe(false);
      expect(oldPlan.amount).toBe(60_000);
      const sponsorship = await admin.sponsorship.findUniqueOrThrow({
        where: { id: sub.body.id },
        include: { plan: true },
      });
      expect(sponsorship.status).toBe('active');
      expect(sponsorship.plan.amount).toBe(60_000);

      const audit = await admin.auditLog.findFirst({
        where: { entityId: res.body.plan.id, action: 'sponsorship_plan.repriced' },
      });
      expect(audit).not.toBeNull();

      // The public page offers only the new amount.
      const summary = await request(server)
        .get(`/public/sponsorships/animals/${needyAnimalId}`)
        .expect(200);
      expect(summary.body.activePlans.map((p: { amount: number }) => p.amount)).toEqual([80_000]);
    });

    it('unmarking stops new sponsors but leaves current sponsorships running (idempotent)', async () => {
      for (let i = 0; i < 2; i++) {
        const res = await request(server)
          .delete(`/sponsorship-plans/animal/${needyAnimalId}`)
          .set('Authorization', `Bearer ${tokenA}`)
          .expect(200);
        expect(res.body.needsSponsorship).toBe(false);
        expect(res.body.plan).toBeNull();
        expect(res.body.activeSponsorsCount).toBe(1);
      }
      const summary = await request(server)
        .get(`/public/sponsorships/animals/${needyAnimalId}`)
        .expect(200);
      expect(summary.body.activePlans).toEqual([]);
    });

    it('marking again reopens sponsorship with the amount given', async () => {
      const res = await request(server)
        .put(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 55_000 })
        .expect(200);
      expect(res.body.needsSponsorship).toBe(true);
      expect(res.body.plan.amount).toBe(55_000);
    });

    it("deny-by-default and tenant isolation: a Person gets 403, Org B gets 404 on Org A's animal", async () => {
      await request(server)
        .put(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${personToken}`)
        .send({})
        .expect(403);
      await request(server)
        .put(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({})
        .expect(404);
      await request(server)
        .get(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);
      await request(server)
        .delete(`/sponsorship-plans/animal/${needyAnimalId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(404);
    });
  });
});
