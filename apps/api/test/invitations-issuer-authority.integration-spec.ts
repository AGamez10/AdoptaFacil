import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { Role } from '@adoptafacil/contracts';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/core/auth/password.service';
import { TokenService } from '../src/core/auth/token.service';
import {
  NOTIFICATION_PORT,
  type NotificationMessage,
  type NotificationPort,
} from '../src/core/notifications/notification.port';
import { purgeOrganizations } from './support/cleanup';
import { LEGAL_MEMBER, LEGAL_ORG } from './support/legal';

/**
 * Run-8 R8-04: an invitation is its issuer's authority, written down. When the
 * issuer is removed or loses the role that allowed it, their pending links
 * stop working (revoked at once, and refused at acceptance by any other path).
 * Own app instance: own throttler budget for the public acceptance route.
 */
class CapturingNotificationPort implements NotificationPort {
  readonly sent: NotificationMessage[] = [];
  async send(message: NotificationMessage): Promise<void> {
    this.sent.push(message);
  }
}

describe("run-8 R8-04: an invitation dies with its issuer's authority", () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const notifications = new CapturingNotificationPort();
  const createdOrgIds: string[] = [];
  const password = 'password-1234';

  interface Actor {
    token: string;
    userId: string;
    orgId: string;
  }

  async function registerOrg(name: string): Promise<Actor> {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: name,
        displayName: 'Owner',
        email: `iss-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    createdOrgIds.push(res.body.user.organizationId);
    await admin.authCredential.update({
      where: { userId: res.body.user.id },
      data: { emailVerifiedAt: new Date() },
    });
    return {
      token: res.body.tokens.accessToken,
      userId: res.body.user.id,
      orgId: res.body.user.organizationId,
    };
  }

  async function memberOf(orgId: string, role: Role): Promise<Actor> {
    const userId = randomUUID();
    const email = `iss-member-${randomUUID()}@test.local`;
    await admin.user.create({
      data: {
        id: userId,
        organizationId: orgId,
        accountType: 'organization',
        email,
        displayName: role,
      },
    });
    await admin.authCredential.create({
      data: {
        userId,
        organizationId: orgId,
        accountType: 'organization',
        email,
        passwordHash: await new PasswordService().hash(password),
        emailVerifiedAt: new Date(),
      },
    });
    await admin.userRole.create({ data: { organizationId: orgId, userId, role } });
    const tokens = await app
      .get(TokenService)
      .issueTokens({ userId, organizationId: orgId, accountType: 'organization', email });
    return { token: tokens.accessToken, userId, orgId };
  }

  const auth = (actor: Actor) => ({ Authorization: `Bearer ${actor.token}` });
  const invite = (actor: Actor, email: string, role: string) =>
    request(server).post('/org/invitations').set(auth(actor)).send({ email, role });
  const accept = (token: string) =>
    request(server)
      .post('/auth/invitations/accept')
      .send({ token, displayName: 'Invitada', password, ...LEGAL_MEMBER });

  function lastTokenFor(email: string): string {
    const message = [...notifications.sent].reverse().find((m) => m.to === email);
    const match = message?.body.match(/\/invitacion#token=([A-Za-z0-9_%-]+)/);
    if (!match) throw new Error(`no invitation link sent to ${email}`);
    return decodeURIComponent(match[1]);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_PORT)
      .useValue(notifications)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await purgeOrganizations(admin, createdOrgIds);
    await admin.$disconnect();
    await app?.close();
  });

  it('removing the Administrator who sent it revokes their pending invitations', async () => {
    const org = await registerOrg('Refugio Admin Retirado');
    const issuer = await memberOf(org.orgId, Role.Administrator);
    const email = `back-${randomUUID()}@test.local`;
    const sent = await invite(issuer, email, Role.Administrator).expect(201);
    const token = lastTokenFor(email);
    await request(server).delete(`/org/members/${issuer.userId}`).set(auth(org)).expect(204);
    expect(
      (await admin.organizationInvitation.findUniqueOrThrow({ where: { id: sent.body.id } }))
        .revokedAt,
    ).not.toBeNull();
    await accept(token).expect(400);
    expect(await admin.authCredential.count({ where: { email } })).toBe(0);
  });

  it('demoting the issuer revokes what they can no longer send; the rest stays', async () => {
    const org = await registerOrg('Refugio Admin Degradado');
    const issuer = await memberOf(org.orgId, Role.Owner);
    const ownerInvite = await invite(issuer, `own-${randomUUID()}@test.local`, Role.Owner).expect(
      201,
    );
    const opEmail = `op-${randomUUID()}@test.local`;
    const opInvite = await invite(issuer, opEmail, Role.Operator).expect(201);
    // Owner → Administrator: the Owner invitation goes, the Operator one stays.
    await request(server)
      .put(`/org/members/${issuer.userId}/role`)
      .set(auth(org))
      .send({ role: Role.Administrator })
      .expect(204);
    const status = async (id: string) =>
      (await admin.organizationInvitation.findUniqueOrThrow({ where: { id } })).revokedAt;
    expect(await status(ownerInvite.body.id)).not.toBeNull();
    expect(await status(opInvite.body.id)).toBeNull();
    // Administrator role revoked through /rbac/roles: the Operator one goes too.
    await request(server)
      .delete(`/rbac/roles/${issuer.userId}/${Role.Administrator}`)
      .set(auth(org))
      .expect(204);
    expect(await status(opInvite.body.id)).not.toBeNull();
  });

  it('at acceptance, an issuer who lost the role by any other path no longer vouches for it', async () => {
    const org = await registerOrg('Refugio Emisor Sin Cargo');
    const issuer = await memberOf(org.orgId, Role.Administrator);
    const email = `late-${randomUUID()}@test.local`;
    await invite(issuer, email, Role.Administrator).expect(201);
    const token = lastTokenFor(email);
    // A path that does not revoke: the row changes under the API.
    await admin.userRole.updateMany({
      where: { organizationId: org.orgId, userId: issuer.userId },
      data: { role: Role.Volunteer },
    });
    await accept(token).expect(400);
    expect(await admin.authCredential.count({ where: { email } })).toBe(0);
    // Control: with the role back, the very same link works.
    await admin.userRole.updateMany({
      where: { organizationId: org.orgId, userId: issuer.userId },
      data: { role: Role.Administrator },
    });
    await accept(token).expect(201);
  });
});
