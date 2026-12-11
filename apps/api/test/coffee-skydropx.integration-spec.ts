import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { totpAt } from '../src/core/auth/mfa/totp';
import { NOTIFICATION_PORT } from '../src/core/notifications/notification.port';
import { mercadoPagoSignatureV1 } from '../src/core/payments/mercadopago-payment.adapter';
import {
  CoffeeCheckoutClient,
  type CoffeePaymentReadBack,
} from '../src/modules/coffee/coffee-checkout.client';
import {
  SkydropxError,
  type SkydropxAddress,
  type SkydropxShipment,
  type SkydropxTracking,
} from '../src/modules/coffee/skydropx.client';
import { SkydropxClient } from '../src/modules/coffee/skydropx.client';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_ORG } from './support/legal';
import { approveTestOrganization } from './support/organization-status';
import { createStaffMember, type StaffMember } from './support/platform-team';
import { CapturingNotificationPort } from './support/signers';

const WEBHOOK_SECRET = 'coffee-skx-webhook-secret-test';
const SKX_TOKEN = 'skx-webhook-token-0123456789abcdef';
const PLATFORM_MP_USER = '700100201';

class FakeCoffeeCheckout {
  readonly payments = new Map<string, CoffeePaymentReadBack>();
  isConfigured = () => true;
  isTest = () => false;
  async createPreference(input: { reference: string }) {
    return {
      id: 'p',
      checkoutUrl: `https://www.mercadopago.com.co/checkout/v1/redirect?pref_id=${input.reference}`,
    };
  }
  platformUserId = async () => PLATFORM_MP_USER;
  async getPayment(id: string) {
    const p = this.payments.get(id);
    if (!p) throw new Error('not found');
    return p;
  }
}

/** Skydropx simulado: cero red, se ve qué se compró. */
class FakeSkydropx {
  readonly shipments: Array<{ rateId: string; to: SkydropxAddress }> = [];
  tracking: SkydropxTracking = { status: 'label_created', events: [] };
  failRate: string | null = null;
  isConfigured = () => true;
  async quote() {
    return {
      id: 'q1',
      rates: [
        {
          id: 'rate-cheap',
          carrier: 'interrapidisimo',
          service: 'Mensajería',
          days: 3,
          totalCop: 11_500,
        },
        { id: 'rate-fast', carrier: 'coordinadora', service: 'Express', days: 1, totalCop: 19_900 },
      ],
    };
  }
  async createShipment(input: { rateId: string; to: SkydropxAddress }): Promise<SkydropxShipment> {
    if (input.rateId === this.failRate) throw new SkydropxError('rate expired', 422);
    this.shipments.push(input);
    return {
      id: `sh-${this.shipments.length}`,
      workflowStatus: 'success',
      trackingNumber: `2400${this.shipments.length}99887766`,
      carrier: input.rateId === 'rate-fast' ? 'coordinadora' : 'interrapidisimo',
      labelUrl: 'https://labels.example.com/guia.pdf',
      status: 'label_created',
    };
  }
  async getShipment(id: string): Promise<SkydropxShipment> {
    return {
      id,
      workflowStatus: 'success',
      trackingNumber: null,
      carrier: null,
      labelUrl: null,
      status: null,
    };
  }
  async trackingFor() {
    return this.tracking;
  }
}

/**
 * Café con envíos de Skydropx: el comprador cotiza según su ciudad, paga la
 * tarifa que eligió (firmada: no la puede cambiar), la guía se compra sola al
 * confirmarse el pago y el comprador sigue el paquete y recibe los correos.
 */
describe('Café: envío con Skydropx (cotización, guía, rastreo)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const mail = new CapturingNotificationPort();
  const mp = new FakeCoffeeCheckout();
  const skx = new FakeSkydropx();
  const ENV: Record<string, string> = {
    PLATFORM_MFA_REQUIRED: 'true',
    MERCADOPAGO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SKYDROPX_CLIENT_ID: 'id',
    SKYDROPX_CLIENT_SECRET: 'secret',
    SKYDROPX_WEBHOOK_TOKEN: SKX_TOKEN,
    SKYDROPX_TRACKING_URL: 'https://rastreo.adoptafacil.org/?guia={tracking}',
    SKYDROPX_ORIGIN_STREET: 'Carrera 43A # 1-50',
    SKYDROPX_ORIGIN_CITY: 'Medellín',
    SKYDROPX_ORIGIN_DEPARTMENT: 'Antioquia',
    SKYDROPX_ORIGIN_PHONE: '3001234567',
    SKYDROPX_ORIGIN_EMAIL: 'cafe@adoptafacil.org',
  };
  const previous: Record<string, string | undefined> = {};

  let lead1: StaffMember;
  let lead2: StaffMember;
  let productCode = '';
  let lotId = '';
  let campaignId = '';
  let offsetMs = 0;
  const realNow = Date.now.bind(Date);
  const nextCode = (m: StaffMember) => {
    offsetMs += 30_000;
    return totpAt(m.totpSecret!, realNow() + offsetMs);
  };
  const as = (m: { token: string }) => ({
    get: (p: string) => request(server).get(p).set('Authorization', `Bearer ${m.token}`),
    post: (p: string, b: object = {}) =>
      request(server).post(p).set('Authorization', `Bearer ${m.token}`).send(b),
  });
  const buyer = {
    fullName: 'Ana Compradora',
    email: 'ana.skx@test.local',
    phone: '+57 300 765 4321',
    address: 'Calle 10 # 20-30 apto 501',
    city: 'Bogotá',
    department: 'Bogotá D.C.',
  };
  const waitFor = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('timeout');
  };

  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      previous[k] = process.env[k];
      process.env[k] = v;
    }
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offsetMs);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CoffeeCheckoutClient)
      .useValue(mp)
      .overrideProvider(SkydropxClient)
      .useValue({
        isConfigured: skx.isConfigured,
        quote: () => skx.quote(),
        createShipment: (i: { rateId: string; to: SkydropxAddress }) => skx.createShipment(i),
        getShipment: (id: string) => skx.getShipment(id),
        tracking: () => skx.trackingFor(),
      })
      .overrideProvider(NOTIFICATION_PORT)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const staff = { enrolled: true, mfaVerified: true };
    lead1 = await createStaffMember(admin, app, { roles: ['platform_super_admin'], ...staff });
    orgIds.push(lead1.orgId);
    lead2 = await createStaffMember(admin, app, {
      teamOrgId: lead1.orgId,
      roles: ['platform_super_admin'],
      ...staff,
    });
    const owner = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Fundación Envíos',
        displayName: 'Owner',
        email: `skx-owner-${randomUUID()}@test.local`,
        password: 'password-owner-123',
      })
      .expect(201);
    orgIds.push(owner.body.user.organizationId);
    await approveTestOrganization(admin, owner.body.user.organizationId);
    campaignId = (
      await request(server)
        .post('/campaigns')
        .set('Authorization', `Bearer ${owner.body.tokens.accessToken}`)
        .send({
          title: 'Cirugía de Toby',
          category: 'surgeries',
          goalAmount: 500_000,
          deadline: '2027-12-31T00:00:00.000Z',
        })
        .expect(201)
    ).body.id;

    await as(lead1)
      .post('/platform/coffee/products', {
        name: 'Café Navidad 500 g',
        presentationGrams: 500,
        qrDomain: 'adoptafacil.org',
      })
      .expect(204);
    const dash = await as(lead1).get('/platform/coffee').expect(200);
    productCode = dash.body.products[0].code;
    const lot = {
      lotCode: 'N1',
      salePriceCop: 30_000,
      unitCostCop: 20_000,
      shippingFeeCop: 8_000,
      stockUnits: 5,
      defaultCampaignId: campaignId,
    };
    await as(lead1)
      .post(`/platform/coffee/products/${dash.body.products[0].id}/lots`, lot)
      .expect(204);
    lotId = (await as(lead1).get('/platform/coffee').expect(200)).body.products[0].lots[0].id;
    const asked = await as(lead1)
      .post('/platform/workspace/approvals', {
        type: 'coffee.lot_publish',
        payload: { lotId, ...lot, lotCode: undefined },
        reason: 'Lote de diciembre',
      })
      .expect(201);
    await as(lead2)
      .post(`/platform/workspace/approvals/${asked.body.id}/approve`, { code: nextCode(lead2) })
      .expect(201);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app?.close();
  });

  let quoteToken = '';
  let reference = '';

  it('la oferta anuncia el envío cotizado y el checkout exige elegir una tarifa', async () => {
    const offer = await request(server).get(`/public/coffee/${productCode}`).expect(200);
    expect(offer.body.shippingQuotes).toBe(true);
    const res = await request(server)
      .post(`/public/coffee/${productCode}/checkout`)
      .send({ lotId, quantity: 1, campaignId, buyer, acceptPrivacy: true })
      .expect(409);
    expect(res.body.code).toBe('SHIPPING_QUOTE_REQUIRED');
  });

  it('cotiza por ciudad y la tarifa firmada no sirve para otra ciudad ni otro precio', async () => {
    const quote = await request(server)
      .post(`/public/coffee/${productCode}/shipping-quote`)
      .send({ lotId, quantity: 2, city: 'Bogotá', department: 'Bogotá D.C.' })
      .expect(200);
    expect(quote.body.options).toHaveLength(2);
    expect(quote.body.options[0]).toMatchObject({
      carrier: 'interrapidisimo',
      priceCop: 11_500,
      cheapest: true,
    });
    expect(quote.body.options[1]).toMatchObject({ carrier: 'coordinadora', fastest: true });
    quoteToken = quote.body.options[0].quoteToken;

    const other = await request(server)
      .post(`/public/coffee/${productCode}/checkout`)
      .send({
        lotId,
        quantity: 2,
        campaignId,
        buyer: { ...buyer, city: 'Soacha', department: 'Cundinamarca' },
        shippingQuoteToken: quoteToken,
        acceptPrivacy: true,
      })
      .expect(409);
    expect(other.body.code).toBe('SHIPPING_QUOTE_INVALID');

    const ok = await request(server)
      .post(`/public/coffee/${productCode}/checkout`)
      .send({
        lotId,
        quantity: 2,
        campaignId,
        buyer,
        shippingQuoteToken: quoteToken,
        acceptPrivacy: true,
      })
      .expect(201);
    // 2 × 30.000 + la tarifa elegida (no el envío fijo del lote).
    expect(ok.body.totalCop).toBe(71_500);
    reference = ok.body.reference;
  });

  it('al confirmarse el pago se compra la guía sola y el comprador recibe el número de guía', async () => {
    const id = '9001';
    mp.payments.set(id, {
      id,
      status: 'approved',
      externalReference: reference,
      amount: 71_500,
      currency: 'COP',
      liveMode: true,
      collectorId: PLATFORM_MP_USER,
    });
    const ts = String(Math.floor(realNow() / 1000));
    const requestId = randomUUID();
    await request(server)
      .post(`/coffee/webhooks/mercadopago?data.id=${id}&type=payment`)
      .set(
        'x-signature',
        `ts=${ts},v1=${mercadoPagoSignatureV1(WEBHOOK_SECRET, id, requestId, ts)}`,
      )
      .set('x-request-id', requestId)
      .send({ type: 'payment', data: { id } })
      .expect(200);

    await waitFor(async () =>
      mail.sent.some((m) => m.template?.event === 'coffee.shipment_on_the_way'),
    );
    expect(skx.shipments).toHaveLength(1);
    expect(skx.shipments[0].rateId).toBe('rate-cheap');
    expect(skx.shipments[0].to).toMatchObject({
      country_code: 'CO',
      area_level1: 'Bogotá D.C.',
      area_level2: 'Bogotá',
      street1: buyer.address,
    });

    const order = await request(server).get(`/public/coffee/orders/${reference}`).expect(200);
    expect(order.body.shipping).toMatchObject({
      carrier: 'interrapidisimo',
      status: 'label_created',
      trackingNumber: '2400199887766',
      trackingUrl: 'https://rastreo.adoptafacil.org/?guia=2400199887766',
    });
    // Ni la guía en PDF (lleva la dirección) ni datos del comprador en lo público.
    const body = JSON.stringify(order.body);
    expect(body).not.toContain('labels.example.com');
    expect(body).not.toContain(buyer.address);
    expect(body).not.toContain(buyer.email);
  });

  it('generar la guía otra vez desde el panel no compra una segunda', async () => {
    const orders = await as(lead1).get('/platform/coffee/orders?status=paid').expect(200);
    const o = orders.body.find((x: { reference: string }) => x.reference === reference);
    expect(o.shipment).toMatchObject({
      labelUrl: 'https://labels.example.com/guia.pdf',
      status: 'label_created',
    });
    await as(lead1).post(`/platform/coffee/orders/${o.id}/label`).expect(204);
    expect(skx.shipments).toHaveLength(1);
  });

  it('el webhook de Skydropx solo abre con su token y el estado se relee en la API', async () => {
    await request(server)
      .post('/coffee/webhooks/skydropx/otro-token-cualquiera-1234567890')
      .send({})
      .expect(404);
    skx.tracking = {
      status: 'delivered',
      events: [
        { at: '2026-12-12T15:00:00.000Z', description: 'Entregado', location: 'Bogotá' },
        { at: '2026-12-11T10:00:00.000Z', description: 'En tránsito', location: null },
      ],
    };
    // El cuerpo dice "cancelado", pero no se le cree: manda la API.
    const res = await request(server)
      .post(`/coffee/webhooks/skydropx/${SKX_TOKEN}`)
      .send({ data: { attributes: { tracking_number: '2400199887766', status: 'CANCELED' } } })
      .expect(200);
    expect(res.body.applied).toBe(1);
    const order = await request(server).get(`/public/coffee/orders/${reference}`).expect(200);
    expect(order.body.shipping.status).toBe('delivered');
    expect(order.body.shipping.deliveredAt).not.toBeNull();
    expect(order.body.shipping.shippedAt).not.toBeNull();
    expect(order.body.shipping.events[0].description).toBe('Entregado');

    // Un segundo aviso no repite el correo de entregado.
    await request(server)
      .post(`/coffee/webhooks/skydropx/${SKX_TOKEN}`)
      .send({ tracking_number: '2400199887766' })
      .expect(200);
    expect(mail.sent.filter((m) => m.template?.event === 'coffee.shipment_delivered')).toHaveLength(
      1,
    );
  });

  it('el formato de Skydropx Colombia (Bearer + data.id del envío) también actualiza el pedido', async () => {
    await request(server)
      .post('/coffee/webhooks/skydropx')
      .set('Authorization', 'Bearer otro-token-cualquiera-1234567890')
      .send({ data: { type: 'resource', id: 'sh-1', attributes: { status: 'status' } } })
      .expect(404);
    const res = await request(server)
      .post('/coffee/webhooks/skydropx')
      .set('Authorization', `Bearer ${SKX_TOKEN}`)
      .send({
        data: {
          type: 'resource',
          id: 'sh-1',
          attributes: { status: 'DELIVERED' },
          links: { related: 'https://pro.skydropx.com.co/api/v1/resource/sh-1' },
        },
      })
      .expect(200);
    expect(res.body.applied).toBe(1);
  });

  it('un aviso con un id que no es de un envío relee los envíos en curso', async () => {
    const res = await request(server)
      .post('/coffee/webhooks/skydropx')
      .set('Authorization', `Bearer ${SKX_TOKEN}`)
      .send({ data: { type: 'resource', id: 'pkg-desconocido-123' } })
      .expect(200);
    // El único envío ya está entregado: nada que releer.
    expect(res.body.applied).toBe(0);
  });

  it('la tarifa elegida al pagar queda congelada con el pedido', async () => {
    const tx = admin.coffeeOrder.updateMany({
      where: { reference },
      data: { shippingCarrier: 'otra' },
    });
    await expect(tx).rejects.toThrow(/immutable/);
  });
});
