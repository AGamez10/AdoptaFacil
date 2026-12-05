import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { IdentityClaims, IdentityPort } from '@adoptafacil/contracts';
import type { AuditService } from '../audit/audit.service';
import type { NotificationPort } from '../notifications/notification.port';
import type { PrismaService } from '../../prisma/prisma.service';
import type { Env } from '../../config/env.validation';
import type { LegalService } from '../legal/legal.service';
import { AuthService } from './auth.service';
import type { PasswordService } from './password.service';
import type { TokenService } from './token.service';

/**
 * Unit tests for Google Sign-In (T-Google-SignIn): auto-link by email to an
 * existing AuthCredential (whatever its original authProvider/accountType),
 * or — the first time — creation of a lightweight PERSON account (never an
 * Organization). Both paths end in the SAME `AuthSession` shape as password
 * login/register. The DB and IdentityPort are mocked; a real Google token is
 * never involved (unit-level, mirrors auth.service.spec.ts's style).
 */

interface TxMock {
  organization: { create: jest.Mock };
  user: { create: jest.Mock; findUnique: jest.Mock };
  authCredential: { create: jest.Mock; update: jest.Mock };
  pushSubscription: { deleteMany: jest.Mock };
  passwordResetToken: { updateMany: jest.Mock };
  organizationInvitation: { updateMany: jest.Mock };
  organizationMercadoPagoConnection: { deleteMany: jest.Mock };
  userRole: { findMany: jest.Mock; deleteMany: jest.Mock };
  orgSignerDesignation: { findMany: jest.Mock; updateMany: jest.Mock };
}

function makeTx(profile: unknown = null): TxMock {
  return {
    organization: { create: jest.fn().mockResolvedValue({}) },
    user: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(profile),
    },
    authCredential: {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    pushSubscription: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    passwordResetToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    organizationInvitation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    organizationMercadoPagoConnection: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    userRole: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    orgSignerDesignation: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
}

function makeService(opts: {
  existingCredential?: unknown;
  claims: IdentityClaims;
  profile?: unknown;
}): {
  service: AuthService;
  tx: TxMock;
  withOrgContext: jest.Mock;
  identity: { verifyGoogleIdToken: jest.Mock };
  tokens: { issueTokens: jest.Mock };
  credentialUpdate: jest.Mock;
  audit: { record: jest.Mock };
} {
  const tx = makeTx(opts.profile ?? null);
  const withOrgContext = jest
    .fn()
    .mockImplementation((_org: string, cb: (t: TxMock) => Promise<unknown>) => cb(tx));
  const prisma = {
    authCredential: {
      findUnique: jest.fn().mockResolvedValue(opts.existingCredential ?? null),
    },
    withOrgContext,
  } as unknown as PrismaService;
  const passwords = {
    hash: jest.fn().mockResolvedValue('random-hash'),
  } as unknown as PasswordService;
  const tokens = {
    issueTokens: jest.fn().mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      tokenType: 'Bearer',
      expiresIn: 900,
    }),
  };
  const notifications = { send: jest.fn() } as unknown as NotificationPort;
  const identity = { verifyGoogleIdToken: jest.fn().mockResolvedValue(opts.claims) };
  const auditMock = { record: jest.fn(), recordWithTx: jest.fn() };
  const audit = auditMock as unknown as AuditService;
  const config = {
    get: (key: string) => (key === 'WEB_BASE_URL' ? 'http://localhost:5173' : undefined),
  } as unknown as ConfigService<Env, true>;
  const service = new AuthService(
    prisma,
    passwords,
    tokens as unknown as TokenService,
    notifications,
    identity as unknown as IdentityPort,
    audit,
    config,
    {} as unknown as LegalService,
  );
  return {
    service,
    tx,
    withOrgContext,
    identity,
    tokens,
    credentialUpdate: tx.authCredential.update,
    audit: auditMock,
  };
}

describe('AuthService.googleSignIn — new account (no existing AuthCredential)', () => {
  it('creates a lightweight PERSON account (never an Organization)', async () => {
    const claims: IdentityClaims = {
      email: 'Nueva@Example.com',
      name: 'Nueva Persona',
      emailVerified: true,
      sub: 'google-sub-1',
    };
    const { service, tx, tokens } = makeService({ existingCredential: null, claims });

    const session = await service.googleSignIn({ idToken: 'fake:nueva@example.com:Nueva Persona' });

    expect(session.user.email).toBe('nueva@example.com');
    expect(session.user.accountType).toBe('person');
    expect(tx.organization.create).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ accountType: 'person', email: 'nueva@example.com' }),
      }),
    );
    expect(tx.authCredential.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountType: 'person',
          authProvider: 'google',
          googleSub: 'google-sub-1',
        }),
      }),
    );
    expect(tokens.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ accountType: 'person' }),
    );
  });

  it('hashes a random, unguessable password — never anything derived from the token', async () => {
    const claims: IdentityClaims = {
      email: 'otra@example.com',
      name: 'Otra Persona',
      emailVerified: true,
      sub: 'google-sub-2',
    };
    const { service, tx } = makeService({ existingCredential: null, claims });

    await service.googleSignIn({ idToken: 'fake:otra@example.com:Otra Persona' });

    const createCall = tx.authCredential.create.mock.calls[0][0];
    expect(createCall.data.passwordHash).toBe('random-hash');
    expect(createCall.data.passwordHash).not.toContain('otra@example.com');
  });
});

describe('AuthService.googleSignIn — auto-link by email', () => {
  it('enters the EXISTING account regardless of its original authProvider/accountType', async () => {
    const claims: IdentityClaims = {
      email: 'existente@example.com',
      name: 'Nombre De Google',
      emailVerified: true,
      sub: 'google-sub-3',
    };
    const existingCredential = {
      userId: 'usr-1',
      organizationId: 'org-1',
      accountType: 'organization',
      email: 'existente@example.com',
      authProvider: 'password',
    };
    const { service, tx, tokens } = makeService({
      existingCredential,
      claims,
      profile: { displayName: 'Nombre Original', phone: null, documentId: null, address: null },
    });

    const session = await service.googleSignIn({
      idToken: 'fake:existente@example.com:Nombre De Google',
    });

    // Enters the SAME account (org account type preserved) — never mutated
    // into a Person, never a second account created.
    expect(session.user.id).toBe('usr-1');
    expect(session.user.organizationId).toBe('org-1');
    expect(session.user.accountType).toBe('organization');
    expect(session.user.displayName).toBe('Nombre Original');
    expect(tx.organization.create).not.toHaveBeenCalled();
    expect(tx.authCredential.create).not.toHaveBeenCalled();
    expect(tokens.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'usr-1',
        organizationId: 'org-1',
        accountType: 'organization',
      }),
    );
  });
});

describe('AuthService.googleSignIn — pre-hijacking (AF-N02)', () => {
  const claims: IdentityClaims = {
    email: 'victima@example.com',
    name: 'Víctima',
    emailVerified: true,
    sub: 'google-sub-victima',
  };

  it('el primer enlace invalida la contraseña que puso quien registró el correo antes', async () => {
    // Un atacante registró victima@example.com con SU contraseña (sin verificar
    // el buzón). Cuando la dueña real entra con Google, esa contraseña muere.
    const existingCredential = {
      id: 'cred-1',
      userId: 'usr-1',
      organizationId: 'org-1',
      accountType: 'person',
      email: 'victima@example.com',
      authProvider: 'password',
      googleSub: null,
      passwordHash: 'hash-del-atacante',
    };
    const { service, credentialUpdate, audit, tx } = makeService({ existingCredential, claims });

    await service.googleSignIn({ idToken: 'x' });

    // Los dispositivos suscritos a avisos push por quien tenía la cuenta salen.
    expect(tx.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { userId: 'usr-1' } });
    expect(credentialUpdate).toHaveBeenCalledWith({
      where: { id: 'cred-1' },
      data: {
        googleSub: 'google-sub-victima',
        authProvider: 'google',
        passwordHash: 'random-hash',
        // RA-01: the previous holder's access tokens die at once.
        sessionsRevokedAt: expect.any(Date),
        emailVerifiedAt: expect.any(Date),
      },
    });
    // Audit run-4 F6: the previous holder's pending reset links die too.
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'usr-1', usedAt: null },
      data: { usedAt: expect.any(Date) },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.google_linked', entityId: 'usr-1' }),
    );
  });

  it('una cuenta ya enlazada a ESA identidad de Google entra sin tocar nada', async () => {
    const existingCredential = {
      id: 'cred-2',
      userId: 'usr-2',
      organizationId: 'org-2',
      accountType: 'person',
      email: 'victima@example.com',
      authProvider: 'google',
      googleSub: 'google-sub-victima',
    };
    const { service, credentialUpdate, tx } = makeService({ existingCredential, claims });
    const session = await service.googleSignIn({ idToken: 'x' });
    expect(session.user.id).toBe('usr-2');
    expect(credentialUpdate).not.toHaveBeenCalled();
    expect(tx.pushSubscription.deleteMany).not.toHaveBeenCalled();
  });

  it('rechaza otra identidad de Google con el mismo correo (401)', async () => {
    const existingCredential = {
      id: 'cred-3',
      userId: 'usr-3',
      organizationId: 'org-3',
      accountType: 'person',
      email: 'victima@example.com',
      authProvider: 'google',
      googleSub: 'otra-identidad',
    };
    const { service, tokens } = makeService({ existingCredential, claims });
    await expect(service.googleSignIn({ idToken: 'x' })).rejects.toThrow('Invalid Google sign-in');
    expect(tokens.issueTokens).not.toHaveBeenCalled();
  });
});

describe('AuthService.googleSignIn — unverified email', () => {
  it('rejects BEFORE the auto-link lookup when Google reports emailVerified: false', async () => {
    // A malicious/misconfigured token claiming an unverified email must never
    // reach the AuthCredential lookup — otherwise it becomes a way to log into
    // ANY existing account just by knowing its email address.
    const claims: IdentityClaims = {
      email: 'victima@example.com',
      name: 'Atacante',
      emailVerified: false,
      sub: 'google-sub-unverified',
    };
    const existingCredential = {
      userId: 'usr-victim',
      organizationId: 'org-victim',
      accountType: 'organization',
      email: 'victima@example.com',
      authProvider: 'password',
    };
    const { service, tx } = makeService({ existingCredential, claims });

    await expect(service.googleSignIn({ idToken: 'irrelevant-mocked-token' })).rejects.toThrow(
      'not verified',
    );

    expect(tx.authCredential.create).not.toHaveBeenCalled();
  });
});

describe('AuthService.googleSignIn — token that fails verification', () => {
  it('answers 401 (never 500) and never touches the database', async () => {
    const { service, identity, withOrgContext } = makeService({
      existingCredential: null,
      claims: {} as IdentityClaims,
    });
    identity.verifyGoogleIdToken.mockRejectedValue(new Error('Invalid Google ID token'));

    await expect(service.googleSignIn({ idToken: 'forged.token.value' })).rejects.toMatchObject({
      status: 401,
    });
    expect(withOrgContext).not.toHaveBeenCalled();
  });

  it('keeps the 404 of the disabled driver (production posture)', async () => {
    const { service, identity } = makeService({
      existingCredential: null,
      claims: {} as IdentityClaims,
    });
    identity.verifyGoogleIdToken.mockRejectedValue(
      new NotFoundException('Google sign-in is not enabled.'),
    );

    await expect(service.googleSignIn({ idToken: 'fake:x@y.z:X' })).rejects.toMatchObject({
      status: 404,
    });
  });
});
