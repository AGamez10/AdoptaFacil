import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
 * Ola 1 · R2-3 (AF-017, condition C9) over HTTP against the real app: member
 * invitations with a random single-use token tied to one organization and one
 * email, with an expiry, only the hash stored, plus the abuse cases (reuse,
 * expiry, revocation, replacement, guessing, cross-organization, role
 * escalation, races, suspended organization).
 *
 * Own app instance so the per-IP throttler budget of the public invitation
 * routes (10/min each) is not shared with other suites; each route is called
 * at most 10 times here.
 */
class CapturingNotificationPort implements NotificationPort {
  readonly sent: NotificationMessage[] = [];
  async send(message: NotificationMessage): Promise<void> {
    this.sent.push(message);
  }
}

describe('Member invitations (R2-3, AF-017)', () => {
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

  let owner: Actor;
  let administrator: Actor;
  let operator: Actor;
  let otherOwner: Actor;

  /** `verified: false` keeps the registering mailbox unproven (run-6 R6-01). */
  async function registerOrg(name: string, { verified = true } = {}): Promise<Actor> {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: name,
        displayName: 'Owner',
        email: `inv-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    createdOrgIds.push(res.body.user.organizationId);
    if (verified) {
      await admin.authCredential.update({
        where: { userId: res.body.user.id },
        data: { emailVerifiedAt: new Date() },
      });
    }
    return {
      token: res.body.tokens.accessToken,
      userId: res.body.user.id,
      orgId: res.body.user.organizationId,
    };
  }

  async function memberOf(orgId: string, role: Role, { verified = true } = {}): Promise<Actor> {
    const userId = randomUUID();
    const email = `inv-member-${randomUUID()}@test.local`;
    const passwordHash = await new PasswordService().hash(password);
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
        passwordHash,
        emailVerifiedAt: verified ? new Date() : null,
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
  const preview = (token: string) =>
    request(server).post('/auth/invitations/preview').send({ token });
  const accept = (token: string, extra: Record<string, unknown> = {}) =>
    request(server)
      .post('/auth/invitations/accept')
      .send({ token, displayName: 'Invitada', password, ...LEGAL_MEMBER, ...extra });

  /** The raw token lives ONLY in the emailed link, in its fragment. */
  function lastTokenFor(email: string): string {
    const message = [...notifications.sent].reverse().find((m) => m.to === email);
    const match = message?.body.match(/\/invitacion#token=([A-Za-z0-9_%-]+)/);
    if (!match) throw new Error(`no invitation link sent to ${email}`);
    return decodeURIComponent(match[1]);
  }

  /** An Owner invitation the unproven account sent before run-6 R6-01: the
   *  mailbox is proven only to send it, then goes back to unproven. */
  async function plantedInvitation(by: Actor, email: string) {
    await admin.authCredential.update({
      where: { userId: by.userId },
      data: { emailVerifiedAt: new Date() },
    });
    const res = await invite(by, email, Role.Owner).expect(201);
    await admin.authCredential.update({
      where: { userId: by.userId },
      data: { emailVerifiedAt: null },
    });
    return { body: res.body as { id: string }, token: lastTokenFor(email) };
  }

  async function invited(role: Role = Role.Operator, by: Actor = owner) {
    const email = `invitee-${randomUUID()}@test.local`;
    const res = await invite(by, email, role).expect(201);
    return { email, id: res.body.id as string, token: lastTokenFor(email) };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_PORT)
      .useValue(notifications)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    owner = await registerOrg('Refugio Invita');
    administrator = await memberOf(owner.orgId, Role.Administrator);
    operator = await memberOf(owner.orgId, Role.Operator);
    otherOwner = await registerOrg('Refugio Ajeno');
  });

  afterAll(async () => {
    await purgeOrganizations(admin, createdOrgIds);
    await admin.$disconnect();
    await app?.close();
  });

  it('an Owner invites: the token is only emailed, the database keeps its hash', async () => {
    const email = `invitee-${randomUUID()}@test.local`;
    const res = await invite(owner, email.toUpperCase(), Role.Veterinarian).expect(201);
    expect(res.body).toMatchObject({
      organizationId: owner.orgId,
      email,
      role: Role.Veterinarian,
      status: 'pending',
      invitedByUserId: owner.userId,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
    // Sin proveedor de correo real se avisa; el enlace solo se devuelve en desarrollo.
    expect(res.body.emailDelivery).toBe('simulated');
    expect(res.body.simulatedInviteLink).toBeUndefined();
    const token = lastTokenFor(email);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const row = await admin.organizationInvitation.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    // 7-day expiry (TODO(client) to confirm), stored in UTC.
    const days = (row.expiresAt.getTime() - row.createdAt.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(7, 2);

    // The email speaks of THIS invitation: its role, who sent it, when it expires.
    const message = [...notifications.sent].reverse().find((m) => m.to === email)!;
    expect(message.subject).toBe('Refugio Invita te invita a su equipo como Veterinario/a');
    expect(message.idempotencyKey).toBe(`org.invitation:${row.id}`);
    expect(message.template).toMatchObject({
      event: 'org.invitation',
      organizationId: owner.orgId,
      organizationName: 'Refugio Invita',
      data: {
        cargo: 'Veterinario/a',
        invitado_por: 'Owner',
        vence: row.expiresAt.toISOString(),
        enlace: `${process.env.WEB_BASE_URL ?? 'http://localhost:5173'}/invitacion#token=${token}`,
      },
    });
    expect(String(message.template?.data.funciones)).toMatch(/^• .*historia clínica/m);
    // Plain-text fallback carries the same role and duties.
    expect(message.body).toContain('con el cargo de Veterinario/a');
    expect(message.body).toContain('• Registrar y actualizar la historia clínica');
    expect(message.body).not.toMatch(/Refugio Ajeno/);
  });

  it('the email names the person who invited and the signer seat, never another tenant', async () => {
    const email = `invitee-${randomUUID()}@test.local`;
    await invite(administrator, email, Role.ReadOnlyAuditor).expect(201);
    const byAdmin = [...notifications.sent].reverse().find((m) => m.to === email)!;
    expect(byAdmin.template?.data).toMatchObject({
      cargo: 'Auditor/a de solo lectura',
      invitado_por: Role.Administrator,
    });

    const signerEmail = `signer-${randomUUID()}@test.local`;
    await request(server)
      .post('/org/invitations')
      .set(auth(owner))
      .send({ email: signerEmail, role: Role.ReadOnlyAuditor, signerRole: 'accountant' })
      .expect(201);
    const toSigner = [...notifications.sent].reverse().find((m) => m.to === signerEmail)!;
    expect(toSigner.subject).toBe('Refugio Invita te invita a su equipo como Contador/a');
    expect(String(toSigner.template?.data.funciones)).toContain('firma');
    const seen = await preview(lastTokenFor(signerEmail)).expect(200);
    expect(seen.body).toMatchObject({ role: Role.ReadOnlyAuditor, signerRole: 'accountant' });
  });

  it('deny-by-default: who may invite, and with which role', async () => {
    const email = () => `invitee-${randomUUID()}@test.local`;
    await invite(administrator, email(), Role.Operator).expect(201);
    // Only an Owner invites an Owner (AF-007 applied to invitations).
    await invite(administrator, email(), Role.Owner).expect(403);
    await invite(operator, email(), Role.Volunteer).expect(403);
    // Platform roles are never invitable; bad input is a 400.
    await invite(owner, email(), Role.PlatformAdmin).expect(400);
    await invite(owner, 'not-an-email', Role.Operator).expect(400);
    await request(server)
      .post('/org/invitations')
      .set(auth(owner))
      .send({ email: email(), role: Role.Operator, organizationId: otherOwner.orgId })
      .expect(400);
    await request(server)
      .post('/org/invitations')
      .send({ email: email(), role: 'operator' })
      .expect(401);
  });

  it('an email that already has an account cannot be invited (409)', async () => {
    const existing = await admin.authCredential.findFirstOrThrow({
      where: { userId: operator.userId },
    });
    await invite(owner, existing.email, Role.Volunteer).expect(409);
  });

  it('preview shows the organization, email and role; bad tokens get one answer', async () => {
    const inv = await invited(Role.Volunteer);
    const res = await preview(inv.token).expect(200);
    expect(res.body).toEqual({
      organizationName: 'Refugio Invita',
      email: inv.email,
      role: Role.Volunteer,
      expiresAt: expect.any(String),
    });
    // A guessed token and a malformed one: same 400, nothing revealed.
    const guessed = await preview('A'.repeat(43)).expect(400);
    expect(guessed.body.message).toBe('Invalid or expired invitation');
    await preview('short').expect(400);
  });

  it('accepting without the legal authorization creates nothing (Ley 1581)', async () => {
    const inv = await invited();
    const res = await accept(inv.token, { legalAcceptances: undefined }).expect(400);
    expect(res.body.code).toBe('LEGAL_ACCEPTANCE_REQUIRED');
    expect(await admin.authCredential.count({ where: { email: inv.email } })).toBe(0);
  });

  it('accepting creates the account INSIDE the inviting organization with the invited role', async () => {
    const inv = await invited(Role.Volunteer);
    const res = await accept(inv.token).expect(201);
    // Same as sign-up: the refresh cookie lets a reload keep the new session.
    expect(String(res.headers['set-cookie'])).toMatch(/af_refresh=.+HttpOnly/i);
    const legal = await admin.legalAcceptance.findMany({
      where: { subjectType: 'user', subjectId: res.body.user.id },
    });
    expect(legal.map((r) => r.documentKey).sort()).toEqual(
      LEGAL_MEMBER.legalAcceptances.map((i) => i.key).sort(),
    );
    expect(res.body.user).toMatchObject({
      email: inv.email,
      accountType: 'organization',
      organizationId: owner.orgId,
    });
    const roles = await request(server)
      .get('/rbac/my-roles')
      .set('Authorization', `Bearer ${res.body.tokens.accessToken}`)
      .expect(200);
    expect(JSON.stringify(roles.body)).toContain(Role.Volunteer);

    // Single use: the same link never works twice.
    await accept(inv.token, { password: 'otra-clave-larga' }).expect(400);
    const list = await request(server).get('/org/invitations').set(auth(owner)).expect(200);
    expect(list.body.find((i: { id: string }) => i.id === inv.id).status).toBe('accepted');

    const audit = await admin.auditLog.findMany({
      where: { organizationId: owner.orgId, entityId: inv.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual(['invitation.created', 'invitation.accepted']);
    expect(JSON.stringify(audit)).not.toContain(inv.token);
  });

  const acceptWithGoogle = (token: string, idToken: string, extra: Record<string, unknown> = {}) =>
    request(server)
      .post('/auth/invitations/accept/google')
      .send({ token, idToken, ...LEGAL_MEMBER, ...extra });

  it('accepting with Google creates the same account when Google vouches for the invited email', async () => {
    const inv = await invited(Role.Volunteer);
    const res = await acceptWithGoogle(inv.token, `fake:${inv.email}:Persona Google`).expect(201);
    expect(res.body.isNewAccount).toBe(true);
    expect(String(res.headers['set-cookie'])).toMatch(/af_refresh=.+HttpOnly/i);
    expect(res.body.user).toMatchObject({
      email: inv.email,
      displayName: 'Persona Google',
      accountType: 'organization',
      organizationId: owner.orgId,
    });
    const credential = await admin.authCredential.findUnique({ where: { email: inv.email } });
    expect(credential?.authProvider).toBe('google');
    // Afterwards the person simply signs in with Google into that account.
    const again = await request(server)
      .post('/auth/google')
      .send({ idToken: `fake:${inv.email}:Persona Google` })
      .expect(200);
    expect(again.body.user.organizationId).toBe(owner.orgId);
    // Single use, like the password path.
    await acceptWithGoogle(inv.token, `fake:${inv.email}:Otra`).expect(400);
  });

  it('a Google account with another email cannot use the link (403), and nothing is created', async () => {
    const inv = await invited();
    const res = await acceptWithGoogle(inv.token, 'fake:alguien-mas@test.local:Intrusa').expect(
      403,
    );
    expect(res.body.code).toBe('INVITATION_EMAIL_MISMATCH');
    expect(await admin.authCredential.count({ where: { email: inv.email } })).toBe(0);
    expect(await admin.authCredential.count({ where: { email: 'alguien-mas@test.local' } })).toBe(
      0,
    );
    // The link still works for the right person.
    await preview(inv.token).expect(200);
  });

  it('accepting with Google still requires the legal authorization (Ley 1581)', async () => {
    const inv = await invited();
    const res = await acceptWithGoogle(inv.token, `fake:${inv.email}:X`, {
      legalAcceptances: undefined,
    }).expect(400);
    expect(res.body.code).toBe('LEGAL_ACCEPTANCE_REQUIRED');
    expect(await admin.authCredential.count({ where: { email: inv.email } })).toBe(0);
  });

  it('run-final V3: Google reclaiming a never-verified org account resets invitations and Mercado Pago', async () => {
    const plant = async (orgId: string) => {
      await admin.organizationMercadoPagoConnection.create({
        data: {
          organizationId: orgId,
          mpUserId: String(Date.now()) + String(Math.floor(Math.random() * 1000)),
          accessTokenEnc: 'x',
          liveMode: true,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    };
    const emailOf = async (actor: Actor) =>
      (await admin.authCredential.findUniqueOrThrow({ where: { userId: actor.userId } })).email;

    // Someone registered the foundation's address (never proven), invited a
    // co-owner and connected a Mercado Pago account.
    // (Run-6 R6-01 now refuses that invitation; the row is planted as legacy.)
    const squatted = await registerOrg('Refugio Ocupado', { verified: false });
    const pending = await plantedInvitation(squatted, `planted-${randomUUID()}@test.local`);
    await plant(squatted.orgId);
    await request(server)
      .post('/auth/google')
      .send({ idToken: `fake:${await emailOf(squatted)}:Dueña Real` })
      .expect(200);
    const invitation = await admin.organizationInvitation.findUniqueOrThrow({
      where: { id: pending.body.id },
    });
    expect(invitation.revokedAt).not.toBeNull();
    expect(
      await admin.organizationMercadoPagoConnection.count({
        where: { organizationId: squatted.orgId },
      }),
    ).toBe(0);
    const audit = await admin.auditLog.findFirst({
      where: { organizationId: squatted.orgId, action: 'auth.google_linked' },
    });
    expect(audit?.metadata).toMatchObject({
      unverifiedReclaim: { invitationsRevoked: 1, mercadopagoDisconnected: true },
    });

    // Control: an owner who already proved the mailbox keeps everything.
    const proven = await registerOrg('Refugio Verificado');
    const kept = await invite(proven, `kept-${randomUUID()}@test.local`, Role.Operator).expect(201);
    await plant(proven.orgId);
    await request(server)
      .post('/auth/google')
      .send({ idToken: `fake:${await emailOf(proven)}:Dueño` })
      .expect(200);
    expect(
      (await admin.organizationInvitation.findUniqueOrThrow({ where: { id: kept.body.id } }))
        .revokedAt,
    ).toBeNull();
    expect(
      await admin.organizationMercadoPagoConnection.count({
        where: { organizationId: proven.orgId },
      }),
    ).toBe(1);
  });

  it('run-5 H1: recovering a squatted org with "Olvidé mi contraseña" resets the planted authority too', async () => {
    const squatted = await registerOrg('Refugio Ocupado por Correo', { verified: false });
    const email = (
      await admin.authCredential.findUniqueOrThrow({ where: { userId: squatted.userId } })
    ).email;
    const planted = `planted-owner-${randomUUID()}@test.local`;
    const pending = await plantedInvitation(squatted, planted);
    const plantedToken = pending.token;
    await admin.organizationMercadoPagoConnection.create({
      data: {
        organizationId: squatted.orgId,
        mpUserId: String(Date.now()) + String(Math.floor(Math.random() * 1000)),
        accessTokenEnc: 'x',
        liveMode: true,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    // The real owner of the mailbox asks for a reset link and uses it.
    await request(server).post('/auth/password-reset').send({ email }).expect(202);
    const start = Date.now();
    const resetMail = () =>
      [...notifications.sent]
        .reverse()
        .find((m) => m.to === email && /reset-password\?token=/.test(m.body));
    while (!resetMail() && Date.now() - start < 15_000) await new Promise((r) => setTimeout(r, 50));
    const resetToken = decodeURIComponent(
      /reset-password\?token=([\w%-]+)/.exec(resetMail()!.body)![1],
    );
    await request(server)
      .post('/auth/password-reset/confirm')
      .send({ token: resetToken, password: 'la-clave-de-la-duena-real' })
      .expect(204);

    expect(
      (await admin.organizationInvitation.findUniqueOrThrow({ where: { id: pending.body.id } }))
        .revokedAt,
    ).not.toBeNull();
    expect(
      await admin.organizationMercadoPagoConnection.count({
        where: { organizationId: squatted.orgId },
      }),
    ).toBe(0);
    // The squatter's planted Owner invitation no longer gets anyone in.
    await accept(plantedToken).expect(400);
    const audit = await admin.auditLog.findFirst({
      where: { organizationId: squatted.orgId, action: 'password_reset.completed' },
    });
    expect(audit?.metadata).toMatchObject({
      unverifiedReclaim: { invitationsRevoked: 1, mercadopagoDisconnected: true },
    });
    // The squatter's session and password are gone.
    await request(server).get('/auth/me').set(auth(squatted)).expect(401);
    await request(server).post('/auth/login').send({ email, password }).expect(401);
  });

  it('run-6 R6-01: an unproven mailbox cannot bring in an Owner/Administrator nor connect Mercado Pago', async () => {
    const squatter = await registerOrg('Refugio Sin Probar', { verified: false });
    for (const role of [Role.Owner, Role.Administrator]) {
      const res = await invite(squatter, `co-${randomUUID()}@test.local`, role).expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    }
    // Run-8 R8-03: nor anyone with less power.
    for (const role of [Role.Operator, Role.Veterinarian, Role.ReadOnlyAuditor]) {
      const res = await invite(squatter, `op-${randomUUID()}@test.local`, role).expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    }
    // Nor promote someone already in the team, by either route (run-8 R8-01).
    const member = await memberOf(squatter.orgId, Role.Operator);
    for (const role of [Role.Owner, Role.Administrator, Role.Veterinarian]) {
      await request(server)
        .put(`/org/members/${member.userId}/role`)
        .set(auth(squatter))
        .send({ role })
        .expect(403);
      const res = await request(server)
        .post('/rbac/roles')
        .set(auth(squatter))
        .send({ userId: member.userId, role })
        .expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    }
    // Nor link a signer.
    const signer = await request(server)
      .post('/org/signers')
      .set(auth(squatter))
      .send({
        role: 'accountant',
        email: `cont-${randomUUID()}@test.local`,
        fullName: 'Contador',
        statutoryDeclaration: true,
      })
      .expect(403);
    expect(signer.body.code).toBe('EMAIL_NOT_VERIFIED');
    expect(
      await admin.userRole.findMany({
        where: { organizationId: squatter.orgId, userId: member.userId },
      }),
    ).toEqual([expect.objectContaining({ role: Role.Operator })]);
    await request(server).get('/org/mercadopago/connect').set(auth(squatter)).expect(403);

    // Once the mailbox is proven, the same promotion goes through.
    await admin.authCredential.update({
      where: { userId: squatter.userId },
      data: { emailVerifiedAt: new Date() },
    });
    await request(server)
      .post('/rbac/roles')
      .set(auth(squatter))
      .send({ userId: member.userId, role: Role.Administrator })
      .expect(201);
  });

  it('run-6 R6-01: a planted co-Owner who already ACCEPTED loses that authority when the real owner recovers the account', async () => {
    const squatted = await registerOrg('Refugio Co-Dueño Plantado', { verified: false });
    const email = (
      await admin.authCredential.findUniqueOrThrow({ where: { userId: squatted.userId } })
    ).email;
    const coOwner = await memberOf(squatted.orgId, Role.Owner);
    const coAdmin = await memberOf(squatted.orgId, Role.Administrator);
    const plantedOperator = await memberOf(squatted.orgId, Role.Operator);
    const plantedVet = await memberOf(squatted.orgId, Role.Veterinarian);
    const plantedAccountant = await memberOf(squatted.orgId, Role.ReadOnlyAuditor);
    await admin.orgSignerDesignation.create({
      data: {
        organizationId: squatted.orgId,
        userId: plantedAccountant.userId,
        role: 'accountant',
        designatedByUserId: squatted.userId,
      },
    });
    // Before the recovery the planted members read the organization.
    await request(server).get('/auth/me').set(auth(plantedOperator)).expect(200);

    await request(server).post('/auth/password-reset').send({ email }).expect(202);
    const start = Date.now();
    const resetMail = () =>
      [...notifications.sent]
        .reverse()
        .find((m) => m.to === email && /reset-password\?token=/.test(m.body));
    while (!resetMail() && Date.now() - start < 15_000) await new Promise((r) => setTimeout(r, 50));
    const resetToken = decodeURIComponent(
      /reset-password\?token=([\w%-]+)/.exec(resetMail()!.body)![1],
    );
    await request(server)
      .post('/auth/password-reset/confirm')
      .send({ token: resetToken, password: 'la-clave-de-la-duena-real' })
      .expect(204);

    // Everyone the squatter planted is out at once, whatever their role
    // (run-8 R8-03), and cannot remove the real owner.
    for (const planted of [coOwner, coAdmin, plantedOperator, plantedVet, plantedAccountant]) {
      await request(server).get('/auth/me').set(auth(planted)).expect(401);
    }
    await request(server).delete(`/org/members/${squatted.userId}`).set(auth(coOwner)).expect(401);
    const roles = await admin.userRole.findMany({ where: { organizationId: squatted.orgId } });
    expect(roles.map((r) => [r.userId, r.role])).toEqual([[squatted.userId, Role.Owner]]);
    const signer = await admin.orgSignerDesignation.findFirstOrThrow({
      where: { organizationId: squatted.orgId, userId: plantedAccountant.userId },
    });
    expect(signer.revokedAt).not.toBeNull();
    // Their accounts stay (the audit names them) but they no longer get in.
    expect(await admin.user.count({ where: { id: plantedOperator.userId } })).toBe(1);
    const audit = await admin.auditLog.findFirst({
      where: { organizationId: squatted.orgId, action: 'password_reset.completed' },
    });
    expect(audit?.metadata).toMatchObject({
      unverifiedReclaim: { privilegedMembersDemoted: 2, membersRemoved: 5, signersRevoked: 1 },
    });
  });

  it('run-5 H4: members who accepted an invitation before email verification existed count as verified', async () => {
    // Legacy state (accepted before 20261203020000): the member opened the
    // emailed invitation, but email_verified_at stayed NULL. The backfill
    // fixes it; a member created by hand without an invitation stays as is.
    const member = await memberOf(owner.orgId, Role.Operator, { verified: false });
    const stranger = await memberOf(owner.orgId, Role.Operator, { verified: false });
    const memberEmail = (
      await admin.authCredential.findUniqueOrThrow({ where: { userId: member.userId } })
    ).email;
    await admin.organizationInvitation.create({
      data: {
        organizationId: owner.orgId,
        email: memberEmail,
        role: Role.Operator,
        tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
        invitedByUserId: owner.userId,
        expiresAt: new Date(Date.now() + 86_400_000),
        acceptedAt: new Date(Date.now() - 86_400_000),
        acceptedUserId: member.userId,
      },
    });
    const sql = readFileSync(
      join(
        __dirname,
        '../../../prisma/migrations/20261205010000_invited_members_email_verified/migration.sql',
      ),
      'utf8',
    );
    await admin.$executeRawUnsafe(sql);
    const verifiedAt = async (userId: string) =>
      (await admin.authCredential.findUniqueOrThrow({ where: { userId } })).emailVerifiedAt;
    expect(await verifiedAt(member.userId)).not.toBeNull();
    expect(await verifiedAt(stranger.userId)).toBeNull();
  });

  it('a new password must meet the policy (12 characters)', async () => {
    const inv = await invited();
    await accept(inv.token, { password: 'corta' }).expect(400);
    await accept(inv.token, { displayName: '' }).expect(400);
  });

  it('expired, revoked and replaced links stop working', async () => {
    const expired = await invited();
    await admin.organizationInvitation.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await preview(expired.token).expect(400);

    const revoked = await invited();
    await request(server).delete(`/org/invitations/${revoked.id}`).set(auth(owner)).expect(204);
    await request(server).delete(`/org/invitations/${revoked.id}`).set(auth(owner)).expect(409);
    await accept(revoked.token).expect(400);

    // Re-inviting the same email replaces the pending link.
    const first = await invited();
    await invite(owner, first.email, Role.Operator).expect(201);
    const second = lastTokenFor(first.email);
    expect(second).not.toBe(first.token);
    await preview(first.token).expect(400);
    await preview(second).expect(200);
  });

  it('another organization can neither see nor revoke these invitations', async () => {
    const inv = await invited();
    const theirs = await request(server).get('/org/invitations').set(auth(otherOwner)).expect(200);
    expect(theirs.body.some((i: { id: string }) => i.id === inv.id)).toBe(false);
    await request(server).delete(`/org/invitations/${inv.id}`).set(auth(otherOwner)).expect(404);
    await request(server).delete('/org/invitations/not-a-uuid').set(auth(owner)).expect(400);
    // An Administrator cannot revoke an Owner invitation.
    const ownerInvite = await invited(Role.Owner);
    await request(server)
      .delete(`/org/invitations/${ownerInvite.id}`)
      .set(auth(administrator))
      .expect(403);
  });

  it('two acceptances of the same link at once: exactly one account is created', async () => {
    const inv = await invited();
    const results = await Promise.all([accept(inv.token), accept(inv.token)]);
    const codes = results.map((r) => r.status).sort();
    // The loser sees the link already used (400) or, past that check, the
    // email already taken (409); never two accounts.
    expect(codes[0]).toBe(201);
    expect([400, 409]).toContain(codes[1]);
    expect(await admin.authCredential.count({ where: { email: inv.email } })).toBe(1);
  });

  it('a suspended organization cannot onboard anyone through a pending link', async () => {
    const inv = await invited();
    await admin.organization.update({ where: { id: owner.orgId }, data: { status: 'suspended' } });
    try {
      await accept(inv.token).expect(400);
      expect(await admin.authCredential.count({ where: { email: inv.email } })).toBe(0);
    } finally {
      await admin.organization.update({ where: { id: owner.orgId }, data: { status: 'draft' } });
    }
  });
});
