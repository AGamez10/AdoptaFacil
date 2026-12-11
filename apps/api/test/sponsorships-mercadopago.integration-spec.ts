import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { mercadoPagoSignatureV1 } from '../src/core/payments/mercadopago-payment.adapter';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_ORG, LEGAL_PERSON } from './support/legal';
import { approveTestOrganization, formalizeTestOrganization } from './support/organization-status';
import { completeTestProfile } from './support/profile';

/**
 * Apadrinamiento cobrado con la cuenta de Mercado Pago DE LA ORGANIZACIÓN, de
 * extremo a extremo con PAYMENT_DRIVER=mercadopago y CERO red (cada llamada a
 * Mercado Pago es un fetch simulado). Es la prueba que respalda encender
 * FEATURE_SPONSORSHIPS en producción (#189):
 *   - sin la cuenta de la organización conectada no se abre ningún cobro (ni
 *     con la cuenta de la plataforma) y el apadrinamiento no queda activo;
 *   - la orden de cada mes se crea con el token de la ORGANIZACIÓN, nunca con
 *     el de la plataforma, y por el valor exacto del plan;
 *   - el aviso firmado se relee con el token de la organización: firma falsa
 *     403; orden de otra cuenta (otro refugio que reusa la referencia) 403;
 *     orden que dice ser de otra cuenta 403; valor distinto nunca paga y queda
 *     auditado; el válido paga el mes UNA sola vez aunque el aviso se repita;
 *   - "Pagar este mes" y los pagos del apadrinamiento quedan cerrados a otras
 *     personas y a otras organizaciones;
 *   - no es una donación: no crea donaciones.
 */
describe('Sponsorships charged with the organization Mercado Pago account (PAY-001)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const savedEnv = { ...process.env };
  const realFetch = globalThis.fetch;

  const ORDERS_SECRET = 'mp-orders-webhook-secret-sponsor';
  const PLATFORM_TOKEN = 'APP_USR-platform-token-sponsor';
  const PLAN_AMOUNT = 30_000;

  /** Cada organización tiene SU cuenta de Mercado Pago. */
  const accounts = {
    a: { token: 'APP_USR-org-a-sponsor', userId: `7${String(Date.now()).slice(-9)}` },
    b: { token: 'APP_USR-org-b-sponsor', userId: `6${String(Date.now()).slice(-9)}` },
  };

  interface Actor {
    token: string;
    userId: string;
    orgId: string;
  }
  let orgA: Actor;
  let orgB: Actor;
  let padrino: Actor;
  let intruso: Actor;
  let planA: string;
  let sponsorshipId: string;
  let reference: string;

  let tokenResponse: Record<string, unknown> = {};
  const orderCalls: { auth: string; body: Record<string, unknown> }[] = [];
  const orders = new Map<string, { token: string; body: Record<string, unknown> }>();

  const as = (actor: Actor) => ({
    get: (path: string) => request(server).get(path).set('Authorization', `Bearer ${actor.token}`),
    post: (path: string, body?: object) =>
      request(server)
        .post(path)
        .set('Authorization', `Bearer ${actor.token}`)
        .send(body ?? {}),
  });

  beforeAll(async () => {
    process.env.PAYMENT_DRIVER = 'mercadopago';
    process.env.MERCADOPAGO_BASE_URL = 'https://api.mp.test';
    process.env.MERCADOPAGO_CLIENT_ID = '5550003';
    process.env.MERCADOPAGO_CLIENT_SECRET = 'mp-client-secret-sponsor';
    process.env.MERCADOPAGO_WEBHOOK_SECRET = 'mp-webhook-secret-sponsor';
    process.env.MERCADOPAGO_ORDERS_WEBHOOK_SECRET = ORDERS_SECRET;
    process.env.MERCADOPAGO_PLATFORM_ACCESS_TOKEN = PLATFORM_TOKEN;
    process.env.API_PUBLIC_BASE_URL = 'https://api.adoptafacil.test';
    process.env.MERCADOPAGO_TEST = 'false';
    globalThis.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization);
      if (u === 'https://api.mp.test/oauth/token') return json(tokenResponse);
      if (u === 'https://api.mp.test/v1/orders' && init?.method === 'POST') {
        orderCalls.push({ auth, body: JSON.parse(String(init?.body)) });
        const id = `ORDSP${orderCalls.length}`;
        return json({
          id,
          checkout_url: `https://www.mercadopago.com.co/checkout/v1/redirect?order_id=${id}`,
        });
      }
      const ord = /^https:\/\/api\.mp\.test\/v1\/orders\/(\w+)$/.exec(u);
      if (ord) {
        // Una orden solo se puede leer con el token de la cuenta que la tiene.
        const found = orders.get(ord[1]);
        return found && auth === `Bearer ${found.token}`
          ? json({ live_mode: true, ...found.body })
          : json({}, 404);
      }
      return realFetch(url, init);
    }) as typeof fetch;

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const registerOrg = async (name: string): Promise<Actor> => {
      const res = await request(server)
        .post('/auth/register/organization')
        .send({
          ...LEGAL_ORG,
          organizationName: name,
          displayName: `Owner ${name}`,
          email: `sponsor-mp-${randomUUID()}@test.local`,
          password: 'password-1234',
        })
        .expect(201);
      orgIds.push(res.body.user.organizationId);
      await approveTestOrganization(admin, res.body.user.organizationId);
      await formalizeTestOrganization(admin, res.body.user.organizationId);
      return {
        token: res.body.tokens.accessToken,
        userId: res.body.user.id,
        orgId: res.body.user.organizationId,
      };
    };
    const registerPerson = async (tag: string): Promise<Actor> => {
      const res = await request(server)
        .post('/auth/register/person')
        .send({
          ...LEGAL_PERSON,
          displayName: `Persona ${tag}`,
          email: `sponsor-mp-${tag}-${randomUUID()}@test.local`,
          password: 'password-1234',
        })
        .expect(201);
      orgIds.push(res.body.user.organizationId);
      await completeTestProfile(admin, res.body.user.id);
      return {
        token: res.body.tokens.accessToken,
        userId: res.body.user.id,
        orgId: res.body.user.organizationId,
      };
    };

    orgA = await registerOrg('Refugio Apadrina MP');
    orgB = await registerOrg('Refugio Vecino Apadrina MP');
    padrino = await registerPerson('padrino');
    intruso = await registerPerson('intruso');

    const animal = await as(orgA)
      .post('/animals', {
        name: 'Lucero',
        species: 'dog',
        sex: 'female',
        size: 'medium',
        approximateAgeMonths: 24,
      })
      .expect(201);
    const plan = await as(orgA)
      .post('/sponsorship-plans', {
        animalId: animal.body.id,
        name: 'Padrinazgo mensual',
        amount: PLAN_AMOUNT,
        periodicity: 'monthly',
      })
      .expect(201);
    planA = plan.body.id;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    process.env = savedEnv;
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app.close();
  });

  /** La organización conecta SU cuenta de Mercado Pago por OAuth. */
  async function connectMercadoPago(actor: Actor, account: { token: string; userId: string }) {
    const res = await as(actor).get('/org/mercadopago/connect').expect(200);
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const cookie = (setCookie.find((c) => c.startsWith('af_mp_oauth=')) as string).split(';')[0];
    const state = new URL(res.body.authorizeUrl).searchParams.get('state');
    tokenResponse = {
      access_token: account.token,
      refresh_token: `TG-refresh-${account.userId}`,
      expires_in: 15_552_000,
      user_id: Number(account.userId),
      public_key: 'APP_USR-public',
      live_mode: true,
    };
    await request(server)
      .get(`/org/mercadopago/callback?code=TG-code-${account.userId}&state=${state}`)
      .set('Cookie', cookie)
      .expect(302);
  }

  const notifyOrder = (orderId: string, ref: string, secret = ORDERS_SECRET) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const requestId = randomUUID();
    const v1 = mercadoPagoSignatureV1(secret, orderId, requestId, ts);
    return request(server)
      .post(`/donations/webhook/mercadopago?data.id=${orderId}&type=order`)
      .set('x-signature', `ts=${ts},v1=${v1}`)
      .set('x-request-id', requestId)
      .send({
        type: 'order',
        action: 'order.processed',
        data: { id: orderId, external_reference: ref },
      });
  };

  const order = (id: string, ref: string, amount: number, over: object = {}) => ({
    id,
    status: 'processed',
    status_detail: 'accredited',
    external_reference: ref,
    total_amount: amount.toFixed(2),
    total_paid_amount: amount.toFixed(2),
    transactions: {
      payments: [
        {
          id: `PAY-${id}`,
          amount: amount.toFixed(2),
          status: 'processed',
          payment_method: { id: 'visa', type: 'credit_card' },
        },
      ],
    },
    ...over,
  });

  const openMonth = async () =>
    admin.sponsorshipPayment.findFirstOrThrow({
      where: { sponsorshipId },
      orderBy: { periodStartedAt: 'desc' },
      include: { attempts: true },
    });

  it('opens NO charge while the organization has not connected its own account', async () => {
    const res = await as(padrino).post('/sponsorships', { planId: planA }).expect(409);
    expect(res.body.message).toMatch(/Mercado Pago/);
    // Nothing went to Mercado Pago: never a fallback to the platform account.
    expect(orderCalls).toHaveLength(0);
    // And the sponsorship it had to create is not left active with nothing to pay.
    const rows = await admin.sponsorship.findMany({ where: { planId: planA } });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('cancelled');
  });

  it("charges the first month with the ORGANIZATION's token, for the exact plan amount", async () => {
    await connectMercadoPago(orgA, accounts.a);
    await connectMercadoPago(orgB, accounts.b);

    const res = await as(padrino).post('/sponsorships', { planId: planA }).expect(201);
    sponsorshipId = res.body.id;
    expect(res.body.status).toBe('active');
    expect(res.body.firstPaymentStatus).toBe('pending');
    expect(res.body.firstPaymentLinkUrl).toContain('mercadopago.com.co');

    expect(orderCalls).toHaveLength(1);
    expect(orderCalls[0].auth).toBe(`Bearer ${accounts.a.token}`);
    expect(orderCalls[0].auth).not.toContain(PLATFORM_TOKEN);
    expect(orderCalls[0].auth).not.toContain(accounts.b.token);
    expect(orderCalls[0].body).toMatchObject({ total_amount: String(PLAN_AMOUNT) });
    // No marketplace split: the platform takes nothing out of the payment.
    expect(JSON.stringify(orderCalls[0].body)).not.toMatch(/marketplace_fee|application_fee/);

    const month = await openMonth();
    expect(month).toMatchObject({ organizationId: orgA.orgId, status: 'pending' });
    reference = month.attempts[0].collectionId as string;
    expect(reference).toBe(orderCalls[0].body.external_reference);
  });

  it('"Pagar este mes" reuses the open link and is closed to anyone but the padrino', async () => {
    const mine = await as(padrino).post(`/sponsorships/${sponsorshipId}/pay`).expect(200);
    expect(mine.body.checkoutUrl).toContain('mercadopago.com.co');
    expect(orderCalls).toHaveLength(1); // same attempt, same order

    await as(intruso).post(`/sponsorships/${sponsorshipId}/pay`).expect(404);
    await as(intruso).post(`/sponsorships/${sponsorshipId}/retry-payment`).expect(404);
    await request(server).post(`/sponsorships/${sponsorshipId}/pay`).expect(401);
    // Another organization cannot read its months either.
    await as(orgB).get(`/sponsorships/${sponsorshipId}/payments`).expect(404);
    expect(orderCalls).toHaveLength(1);
  });

  it('settles the month only on a verified notification of the organization account, once', async () => {
    const paidAudits = () =>
      admin.auditLog.count({
        where: { organizationId: orgA.orgId, action: 'sponsorship.billing_payment_confirmed' },
      });

    // 1. Firma falsa.
    orders.set('ORDSP1', {
      token: accounts.a.token,
      body: order('ORDSP1', reference, PLAN_AMOUNT),
    });
    await notifyOrder('ORDSP1', reference, 'otro-secreto').expect(403);

    // 2. Otro refugio crea en SU cuenta una orden con la referencia del mes de A:
    //    solo se lee con el token de B, así que con el de A no existe.
    orders.set('ORDSPB', {
      token: accounts.b.token,
      body: order('ORDSPB', reference, PLAN_AMOUNT),
    });
    await notifyOrder('ORDSPB', reference).expect(403);

    // 3. Una orden que, leída con el token de A, dice ser de otra cuenta.
    orders.set('ORDSPX', {
      token: accounts.a.token,
      body: order('ORDSPX', reference, PLAN_AMOUNT, { user_id: Number(accounts.b.userId) }),
    });
    await notifyOrder('ORDSPX', reference).expect(403);

    // 4. Valor distinto al del plan: nunca paga y queda para revisión.
    orders.set('ORDSPL', { token: accounts.a.token, body: order('ORDSPL', reference, 1_000) });
    expect((await notifyOrder('ORDSPL', reference).expect(200)).body.applied).toBe(false);
    expect(
      await admin.auditLog.count({
        where: { organizationId: orgA.orgId, action: 'sponsorship.billing_payment_mismatch' },
      }),
    ).toBe(1);

    // 5. Aún sin aprobar en Mercado Pago: no paga.
    orders.set('ORDSPP', {
      token: accounts.a.token,
      body: order('ORDSPP', reference, PLAN_AMOUNT, { status: 'action_required' }),
    });
    expect((await notifyOrder('ORDSPP', reference).expect(200)).body.applied).toBe(false);

    expect((await openMonth()).status).toBe('pending');
    expect(await paidAudits()).toBe(0);

    // 6. El aviso válido paga el mes.
    const ok = await notifyOrder('ORDSP1', reference).expect(200);
    expect(ok.body).toEqual({ applied: true, status: 'approved', donationId: null });
    const month = await openMonth();
    expect(month.status).toBe('paid');
    expect(month.paidAt).toBeTruthy();
    expect(month.attempts[0].result).toBe('paid');
    expect(await paidAudits()).toBe(1);

    // 7. Mercado Pago repite el aviso: no se vuelve a pagar ni a auditar.
    const again = await notifyOrder('ORDSP1', reference).expect(200);
    expect(again.body.applied).toBe(false);
    await Promise.all([notifyOrder('ORDSP1', reference), notifyOrder('ORDSP1', reference)]);
    expect(await paidAudits()).toBe(1);
    expect(await admin.sponsorshipPayment.count({ where: { sponsorshipId } })).toBe(1);

    // The padrino is up to date: nothing left to pay this month.
    await as(padrino).post(`/sponsorships/${sponsorshipId}/pay`).expect(409);

    // Not a donation: nothing lands in donations.
    expect(await admin.donation.count({ where: { organizationId: orgA.orgId } })).toBe(0);
    expect(await admin.donation.count({ where: { organizationId: orgB.orgId } })).toBe(0);
  });

  it('two notifications of the same payment arriving at once settle the month once', async () => {
    const second = await as(intruso).post('/sponsorships', { planId: planA }).expect(201);
    const month = await admin.sponsorshipPayment.findFirstOrThrow({
      where: { sponsorshipId: second.body.id },
      include: { attempts: true },
    });
    const ref = month.attempts[0].collectionId as string;
    orders.set('ORDSPR', { token: accounts.a.token, body: order('ORDSPR', ref, PLAN_AMOUNT) });

    const results = await Promise.all(
      Array.from({ length: 4 }, () => notifyOrder('ORDSPR', ref).expect(200)),
    );
    expect(results.filter((r) => r.body.applied)).toHaveLength(1);
    expect(
      await admin.auditLog.count({
        where: {
          organizationId: orgA.orgId,
          action: 'sponsorship.billing_payment_confirmed',
          entityId: month.id,
        },
      }),
    ).toBe(1);
    expect(
      (await admin.sponsorshipPayment.findUniqueOrThrow({ where: { id: month.id } })).status,
    ).toBe('paid');
  });

  it('a notification with an unknown reference settles nothing', async () => {
    orders.set('ORDSPU', {
      token: accounts.a.token,
      body: order('ORDSPU', 'af-no-existe', PLAN_AMOUNT),
    });
    const res = await notifyOrder('ORDSPU', 'af-no-existe').expect(200);
    expect(res.body.applied).toBe(false);
  });
});
