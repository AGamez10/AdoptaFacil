import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { Role } from '@adoptafacil/contracts';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  NOTIFICATION_PORT,
  type NotificationMessage,
  type NotificationPort,
} from '../src/core/notifications/notification.port';
import { PlansService } from '../src/core/plans/plans.service';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_MEMBER, LEGAL_ORG } from './support/legal';
import { approveTestOrganization } from './support/organization-status';

/**
 * Run-7 R7-04: replacing a signer (`POST /org/signers`) is revoking the old
 * one: their read-only access and sessions end. And no route takes a team
 * seat past the plan: neither restoring a replaced signer nor promoting a
 * designated signer (who holds no seat) to a team role.
 */
class Capture implements NotificationPort {
  readonly sent: NotificationMessage[] = [];
  async send(m: NotificationMessage): Promise<void> {
    this.sent.push(m);
  }
}

describe('Signer replacement and team seats (run-7 R7-04)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const notifications = new Capture();
  const orgs: string[] = [];
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let owner: Record<string, string>;
  let orgId = '';

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_PORT)
      .useValue(notifications)
      .compile();
    app = ref.createNestApplication();
    await app.init();
    server = app.getHttpServer();
    const plans = app.get(PlansService);
    Object.defineProperty(plans, 'enforced', { value: true, configurable: true });
    Object.defineProperty(plans, 'promoEndsAt', {
      value: new Date(Date.now() - 86_400_000),
      configurable: true,
    });

    const reg = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Firmantes',
        displayName: 'Owner',
        email: `own-${randomUUID()}@test.local`,
        password: 'password-1234',
      })
      .expect(201);
    orgId = reg.body.user.organizationId as string;
    orgs.push(orgId);
    await approveTestOrganization(admin, orgId);
    await admin.organizationSubscription.deleteMany({ where: { organizationId: orgId } }); // Free
    owner = auth(reg.body.tokens.accessToken);
    // Fill the Free plan: Owner + 2 operators = 3/3.
    for (let i = 0; i < 2; i += 1) {
      await request(server)
        .post('/org/invitations')
        .set(owner)
        .send({ email: `op-${randomUUID()}@test.local`, role: Role.Operator })
        .expect(201);
    }
    await request(server)
      .post('/org/invitations')
      .set(owner)
      .send({ email: `op-${randomUUID()}@test.local`, role: Role.Operator })
      .expect(403);
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgs);
    await admin.$disconnect();
    await app?.close();
  });

  const tokenFor = (email: string) => {
    const m = [...notifications.sent].reverse().find((x) => x.to === email);
    return decodeURIComponent(/\/invitacion#token=([A-Za-z0-9_%-]+)/.exec(m!.body)![1]);
  };

  const accountant = async () => {
    const email = `acct-${randomUUID()}@test.local`;
    await request(server)
      .post('/org/invitations')
      .set(owner)
      .send({ email, role: Role.ReadOnlyAuditor, signerRole: 'accountant' })
      .expect(201);
    const acc = await request(server)
      .post('/auth/invitations/accept')
      .send({
        token: tokenFor(email),
        displayName: 'Contador',
        password: 'password-1234',
        ...LEGAL_MEMBER,
      })
      .expect(201);
    return {
      token: acc.body.tokens.accessToken as string,
      refresh: acc.body.tokens.refreshToken as string,
      userId: acc.body.user.id as string,
    };
  };

  it('the replaced accountant loses the books and the session at once', async () => {
    const old = await accountant();
    await request(server).get('/org/accounting').set(auth(old.token)).expect(200);
    await request(server)
      .post('/org/signers')
      .set(owner)
      .send({
        email: `new-${randomUUID()}@test.local`,
        fullName: 'Contadora nueva',
        role: 'accountant',
        statutoryDeclaration: true,
      })
      .expect(201);
    await request(server).get('/org/accounting').set(auth(old.token)).expect(401);
    await request(server).post('/auth/refresh').send({ refreshToken: old.refresh }).expect(401);
    expect(
      await admin.userRole.count({ where: { organizationId: orgId, userId: old.userId } }),
    ).toBe(0);
  });

  it('neither a replaced nor a current signer becomes Administrator past the plan cap', async () => {
    const signers = await request(server).get('/org/signers').set(owner).expect(200);
    for (const s of signers.body as Array<{ id: string; status: string }>) {
      if (s.status === 'active') await request(server).delete(`/org/signers/${s.id}`).set(owner);
    }
    const current = await accountant();
    // A designated signer is never given a team role (run-final B12).
    await request(server)
      .put(`/org/members/${current.userId}/role`)
      .set(owner)
      .send({ role: Role.Administrator })
      .expect(409);

    await request(server)
      .post('/org/signers')
      .set(owner)
      .send({
        email: `ph-${randomUUID()}@test.local`,
        fullName: 'Nuevo',
        role: 'accountant',
        statutoryDeclaration: true,
      })
      .expect(201);
    // Once replaced, restoring them takes a seat, and the plan is full.
    const promote = await request(server)
      .put(`/org/members/${current.userId}/role`)
      .set(owner)
      .send({ role: Role.Administrator })
      .expect(403);
    expect(promote.body.code).toBe('PLAN_REQUIRED');
    expect(
      await admin.userRole.count({ where: { organizationId: orgId, role: Role.Administrator } }),
    ).toBe(0);
    const plan = await request(server).get('/org/plan').set(owner).expect(200);
    expect(plan.body.usage.members).toBeLessThanOrEqual(3);
  });
});
