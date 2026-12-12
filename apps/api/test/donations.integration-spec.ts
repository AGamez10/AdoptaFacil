import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { getStorageToken } from '@nestjs/throttler';
import { computeBreakdown, INFORMAL_DONATIONS_MONTHLY_CAP_COP } from '@adoptafacil/contracts';
import { AppModule } from '../src/app.module';
import { purgeOrganizations } from './support/cleanup';
import { completeTestProfile } from './support/profile';
import { LEGAL_GUEST, LEGAL_ORG, LEGAL_PERSON } from './support/legal';
import { approveTestOrganization, formalizeTestOrganization } from './support/organization-status';

/**
 * M05 donations (T-050, P1) end-to-end: an authenticated PERSON donates to an
 * organization, the breakdown is the single source (computeBreakdown), the collection
 * runs through the PaymentPort (fake), and on the gateway webhook the donation is
 * approved and an automatic receipt is emitted — idempotent by idempotencyKey (no
 * double donation) and by webhook dedupKey (no second receipt). Every invariant
 * holds: role gating (received list = org roles), cross-tenant isolation, and the
 * donor sees only THEIR OWN receipt.
 */
describe('Donations (M05: donate + breakdown + receipt)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';

  let orgToken = '';
  let orgId = '';
  let otherToken = '';
  let personToken = '';
  let person2Token = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const orgReg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Beneficiario',
        displayName: 'Owner Refugio',
        email: `t050-org-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    orgToken = orgReg.body.tokens.accessToken;
    orgId = orgReg.body.user.organizationId;
    await approveTestOrganization(admin, orgReg.body.user.organizationId);
    await formalizeTestOrganization(admin, orgReg.body.user.organizationId);
    orgIds.push(orgId);

    const otherReg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Otra Org',
        displayName: 'Owner Otra',
        email: `t050-other-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    otherToken = otherReg.body.tokens.accessToken;
    orgIds.push(otherReg.body.user.organizationId);
    await approveTestOrganization(admin, otherReg.body.user.organizationId);
    await formalizeTestOrganization(admin, otherReg.body.user.organizationId);

    const personReg = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Persona Donante',
        email: `t050-p1-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    personToken = personReg.body.tokens.accessToken;
    orgIds.push(personReg.body.user.organizationId);
    await completeTestProfile(admin, personReg.body.user.id);

    const person2Reg = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Otra Persona',
        email: `t050-p2-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    person2Token = person2Reg.body.tokens.accessToken;
    orgIds.push(person2Reg.body.user.organizationId);
    await completeTestProfile(admin, person2Reg.body.user.id);
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app.close();
  });

  const orgKey = `org-mode-${randomUUID()}`;
  let orgDonationId = '';
  let orgCollectionId = '';

  it('lets a person donate; org mode ⇒ amountCharged = intendedAmount (breakdown = computeBreakdown)', async () => {
    const res = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        organizationId: orgId,
        intendedAmount: 50000,
        idempotencyKey: orgKey,
      })
      .expect(201);

    expect(res.body.status).toBe('pending');
    expect(res.body.organizationId).toBe(orgId);
    const expected = computeBreakdown(50000);
    expect(res.body.amountCharged).toBe(50000);
    expect(res.body.breakdown).toEqual(expected);
    // 0 %: no AdoptaFácil fee; the real Mercado Pago fee only exists once the
    // payment is confirmed (read-back), never estimated here.
    expect(res.body.breakdown.net).toBe(50000);
    // The just-created donation carries the checkout link (FakePaymentAdapter
    // always returns one too, see payments.ts) — never persisted, only on
    // THIS response (see the field's doc comment on the `Donation` contract).
    expect(typeof res.body.paymentLinkUrl).toBe('string');
    expect(res.body.paymentLinkUrl.length).toBeGreaterThan(0);
    orgDonationId = res.body.id;
    orgCollectionId = res.body.collectionId;
  });

  it('PUBLIC "gracias" lookup resolves status/amount/org name by collectionId, never the payer', async () => {
    const res = await request(server)
      .get(`/public/donations/status/${orgCollectionId}`)
      .expect(200);
    expect(res.body).toEqual({
      status: 'pending',
      amountCharged: 50000,
      currency: 'COP',
      organizationName: 'Refugio Beneficiario',
    });
    expect(res.body.payer).toBeUndefined();
    expect(res.body.id).toBeUndefined();
  });

  it('PUBLIC "gracias" lookup: an unknown reference is a generic 404', async () => {
    await request(server).get('/public/donations/status/does-not-exist').expect(404);
  });

  it('is idempotent by idempotencyKey: a retry returns the SAME donation (no double charge)', async () => {
    const res = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        organizationId: orgId,
        intendedAmount: 50000,
        idempotencyKey: orgKey,
      })
      .expect(201);
    expect(res.body.id).toBe(orgDonationId);
  });

  it('PAY-4: la clave de otro donante no devuelve su donación (409 sin datos)', async () => {
    // Otra persona autenticada reusa la clave de la donación anterior.
    const res = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${person2Token}`)
      .send({ organizationId: orgId, intendedAmount: 50000, idempotencyKey: orgKey })
      .expect(409);
    expect(JSON.stringify(res.body)).not.toContain(orgDonationId);

    // Un invitado tampoco (ni con otro correo).
    const guestKey = `pay4-guest-${randomUUID()}`;
    const guestBody = {
      ...LEGAL_GUEST,
      organizationId: orgId,
      intendedAmount: 20000,
      idempotencyKey: guestKey,
      payer: { email: 'pedro@example.test', fullName: 'Pedro Pagador', documentId: 'CC-1111' },
    };
    const first = await request(server).post('/donations').send(guestBody).expect(201);
    const replay = await request(server)
      .post('/donations')
      .send({ ...guestBody, payer: { email: 'otro@example.test' } })
      .expect(409);
    expect(JSON.stringify(replay.body)).not.toContain('CC-1111');
    // El mismo invitado sí recupera su donación.
    const same = await request(server).post('/donations').send(guestBody).expect(201);
    expect(same.body.id).toBe(first.body.id);
  });

  it('PAY-3: un monto enorme da 400, nunca 500', async () => {
    for (const intendedAmount of [100_000_001, 3_000_000_000, 1e15]) {
      await request(server)
        .post('/donations')
        .set('Authorization', `Bearer ${personToken}`)
        .send({ organizationId: orgId, intendedAmount, idempotencyKey: `pay3-${randomUUID()}` })
        .expect(400);
    }
  });

  it('0 %: the donor pays exactly the chosen amount and the org receives all of it', async () => {
    const res = await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        organizationId: orgId,
        intendedAmount: 50000,
        idempotencyKey: `zero-fee-${randomUUID()}`,
      })
      .expect(201);
    expect(res.body.amountCharged).toBe(50000);
    expect(res.body.breakdown).toEqual(computeBreakdown(50000));
    expect(res.body.breakdown).toMatchObject({ platformFee: 0, platformIva: 0, net: 50000 });
  });

  it('a field to make the donor pay a fee is rejected (strict schema, 400)', async () => {
    await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        organizationId: orgId,
        intendedAmount: 50000,
        idempotencyKey: `fee-field-${randomUUID()}`,
        commissionPayer: 'donor',
      })
      .expect(400);
  });

  it('rejects a below-minimum amount (400) and denies received-list to a non-org role (403)', async () => {
    await request(server)
      .post('/donations')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        organizationId: orgId,
        intendedAmount: 10,
        idempotencyKey: `too-small-${randomUUID()}`,
      })
      .expect(400);

    await request(server)
      .get('/donations/received')
      .set('Authorization', `Bearer ${personToken}`)
      .expect(403);
  });

  it('approves via the gateway webhook and emits an automatic receipt', async () => {
    const res = await request(server)
      .post('/donations/webhook')
      .set('x-signature', 'fake-sig')
      .send({ collectionId: orgCollectionId, status: 'approved', eventId: 'evt-org-1' })
      .expect(200);
    expect(res.body.applied).toBe(true);
    expect(res.body.status).toBe('approved');

    const received = await request(server)
      .get('/donations/received')
      .set('Authorization', `Bearer ${orgToken}`)
      .expect(200);
    const donation = received.body.find((d: { id: string }) => d.id === orgDonationId);
    expect(donation.status).toBe('approved');
    expect(donation.receipt).toBeTruthy();
    expect(donation.receipt.intendedAmount).toBe(50000);
  });

  it('is idempotent by dedupKey: a repeated webhook does NOT emit a second receipt', async () => {
    const res = await request(server)
      .post('/donations/webhook')
      .set('x-signature', 'fake-sig')
      .send({ collectionId: orgCollectionId, status: 'approved', eventId: 'evt-org-1' })
      .expect(200);
    // Already settled ⇒ no-op.
    expect(res.body.applied).toBe(false);

    // Exactly one receipt row exists for the donation (unique dedup_key guard).
    const receipts = await admin.donationReceipt.findMany({ where: { donationId: orgDonationId } });
    expect(receipts).toHaveLength(1);
  });

  it('isolates donations across orgs: another org never sees this org’s donations', async () => {
    const mine = await request(server)
      .get('/donations/received')
      .set('Authorization', `Bearer ${orgToken}`)
      .expect(200);
    expect(mine.body.some((d: { id: string }) => d.id === orgDonationId)).toBe(true);

    const other = await request(server)
      .get('/donations/received')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(other.body.some((d: { id: string }) => d.id === orgDonationId)).toBe(false);
  });

  it('lets the donor see their own donations and receipt, but not another donor’s', async () => {
    const mine = await request(server)
      .get('/donations/mine')
      .set('Authorization', `Bearer ${personToken}`)
      .expect(200);
    const mineDonation = mine.body.find((d: { id: string }) => d.id === orgDonationId);
    expect(mineDonation).toBeTruthy();
    // S1-02: the donor's inbox resolves the beneficiary org's display name
    // (not just its id) via a batched lookup, no N+1.
    expect(mineDonation.organizationName).toBe('Refugio Beneficiario');

    const receipt = await request(server)
      .get(`/donations/${orgDonationId}/receipt`)
      .set('Authorization', `Bearer ${personToken}`)
      .expect(200);
    expect(receipt.body.intendedAmount).toBe(50000);

    // A different person cannot fetch this donation's receipt (identity guard).
    await request(server)
      .get(`/donations/${orgDonationId}/receipt`)
      .set('Authorization', `Bearer ${person2Token}`)
      .expect(404);
  });

  // Dueño (2026-11-07): solo cobran organizaciones formalizadas. Una informal
  // no recibe donaciones, ni por API ni en la disponibilidad pública.
  it('an INFORMAL organization cannot collect: 409 on donate and not available publicly', async () => {
    await admin.organizationProfile.update({
      where: { organizationId: orgId },
      data: { formalizationState: 'informal' },
    });
    try {
      const avail = await request(server)
        .get(`/public/donations/organizations/${orgId}/availability`)
        .expect(200);
      expect(avail.body.canReceiveDonations).toBe(false);
      await request(server)
        .post('/donations')
        .set('Authorization', `Bearer ${personToken}`)
        .send({
          organizationId: orgId,
          intendedAmount: 20_000,
          idempotencyKey: `informal-${randomUUID()}`,
        })
        .expect(409);
    } finally {
      await admin.organizationProfile.update({
        where: { organizationId: orgId },
        data: { formalizationState: 'formalizada' },
      });
    }
  });

  // Dueño (2026-12-12): un rescatista NO formalizado sí recibe donaciones
  // únicas, con la cédula del responsable aprobada, aviso aceptado por el
  // donante y tope mensual. Los apadrinamientos siguen siendo de personas jurídicas.
  it('a NON-formalized org with the responsible ID approved collects, with notice and monthly cap', async () => {
    const reg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Rescatista Informal',
        displayName: 'Responsable Informal',
        email: `t050-inf-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    const informalId = reg.body.user.organizationId as string;
    orgIds.push(informalId);
    await approveTestOrganization(admin, informalId);
    await formalizeTestOrganization(admin, informalId, 'informal');
    const availability = () =>
      request(server).get(`/public/donations/organizations/${informalId}/availability`).expect(200);
    const donate = (intendedAmount: number, ack?: boolean) =>
      request(server)
        .post('/donations')
        .set('Authorization', `Bearer ${personToken}`)
        .send({
          organizationId: informalId,
          intendedAmount,
          idempotencyKey: `inf-${randomUUID()}`,
          ...(ack === undefined ? {} : { acknowledgedNaturalPersonRecipient: ack }),
        });

    // Sin la cédula aprobada: no cobra.
    expect((await availability()).body).toEqual({
      organizationId: informalId,
      canReceiveDonations: false,
    });
    await donate(20_000, true).expect(409);

    await admin.organizationDocument.create({
      data: {
        organizationId: informalId,
        type: 'legal_representative_id',
        storageRef: `test/${randomUUID()}.pdf`,
        version: 1,
        status: 'approved',
        reviewedAt: new Date(),
      },
    });
    expect((await availability()).body).toEqual({
      organizationId: informalId,
      canReceiveDonations: true,
      recipientKind: 'natural_person',
    });

    // Sin aceptar el aviso: 400 y nada creado.
    const noAck = await donate(20_000).expect(400);
    expect(noAck.body.code).toBe('NATURAL_PERSON_ACK_REQUIRED');
    await donate(20_000, false).expect(400);
    expect(await admin.donation.count({ where: { organizationId: informalId } })).toBe(0);

    // Con el aviso aceptado: se crea y la auditoría guarda la prueba.
    const ok = await donate(20_000, true).expect(201);
    const audit = await admin.auditLog.findFirst({
      where: { organizationId: informalId, action: 'donation.created', entityId: ok.body.id },
    });
    expect(audit?.metadata).toMatchObject({
      recipientKind: 'natural_person',
      naturalPersonNoticeAccepted: true,
    });

    // Por encima del tope mensual (el pendiente reciente ya cuenta): 409.
    await donate(INFORMAL_DONATIONS_MONTHLY_CAP_COP, true).expect(409);
    expect(await admin.donation.count({ where: { organizationId: informalId } })).toBe(1);

    // El estado de cobros que ve la organización lo dice (no "Cobros activos" a secas).
    const status = await request(server)
      .get('/org/mercadopago/status')
      .set('Authorization', `Bearer ${reg.body.tokens.accessToken}`);
    expect(status.status).toBe(200);
    expect(status.body.donations).toMatchObject({
      allowed: true,
      recipientKind: 'natural_person',
      monthlyCap: INFORMAL_DONATIONS_MONTHLY_CAP_COP,
      receivedThisMonth: 20_000,
    });
  });

  it('run-final B4: POST /donations has a per-client budget (20 per 10 minutes)', async () => {
    const storage = app.get<{ storage?: Map<string, unknown> }>(getStorageToken(), {
      strict: false,
    });
    storage?.storage?.clear();
    // Bodies that fail validation still spend the budget: no order is created.
    for (let i = 0; i < 20; i += 1) {
      await request(server).post('/donations').send({}).expect(400);
    }
    await request(server).post('/donations').send({}).expect(429);
    storage?.storage?.clear();
  });
});
