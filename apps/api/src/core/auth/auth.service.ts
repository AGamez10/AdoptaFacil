import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  type AccountType,
  type AuthenticatedUser,
  type AuthSession,
  type AuthTokens,
  type CompleteProfileInput,
  type GoogleSignInInput,
  type IdentityPort,
  type LoginDto,
  type RegisterOrganizationDto,
  type LegalAcceptanceItem,
  type RegisterPersonDto,
  requiredLegalDocuments,
  OrganizationStatus,
  Role,
} from '@adoptafacil/contracts';
import { AuditService } from '../audit/audit.service';
import { IDENTITY_PORT } from '../identity/identity.port';
import { LegalService, type LegalRequestContext } from '../legal/legal.service';
import { NOTIFICATION_PORT, type NotificationPort } from '../notifications/notification.port';
import { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_ANIMAL_BREEDS } from '../../modules/animals/animal-breeds.catalog';
import type { Env } from '../../config/env.validation';
import type { RequestUser } from './auth.types';
import { PasswordService } from './password.service';
import { buildEmailVerificationLink, buildPasswordResetLink } from './password-reset-link';
import { TokenService } from './token.service';
import { assignInitialPortalSlug } from './initial-portal-slug';

/** What a first proof of a never-verified organization mailbox reset. */
type UnprovenReclaim = {
  invitationsRevoked: number;
  mercadopagoDisconnected: boolean;
  privilegedMembersDemoted: number;
  /** Run-8 R8-03: everyone else in the team, whatever their role. */
  membersRemoved: number;
  signersRevoked: number;
};

/** How long a password-reset token stays valid (short-lived, single-use). */
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Generic message returned whenever a reset token is missing/expired/used/invalid
 * — never reveals which condition failed, to avoid leaking token state.
 */
const INVALID_RESET_TOKEN = 'Invalid or expired password reset token';
const EMAIL_VERIFICATION_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
const INVALID_VERIFICATION_TOKEN = 'Invalid or expired email verification link';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly webBaseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    @Inject(NOTIFICATION_PORT) private readonly notifications: NotificationPort,
    @Inject(IDENTITY_PORT) private readonly identity: IdentityPort,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
    private readonly legal: LegalService,
  ) {
    this.webBaseUrl = config.get('WEB_BASE_URL', { infer: true });
  }

  async registerOrganization(
    dto: RegisterOrganizationDto,
    context: LegalRequestContext = {},
  ): Promise<AuthSession> {
    return this.register(
      'organization',
      dto.email,
      dto.password,
      dto.displayName,
      dto.organizationName,
      dto.legalAcceptances,
      context,
    );
  }

  async registerPerson(
    dto: RegisterPersonDto,
    context: LegalRequestContext = {},
  ): Promise<AuthSession> {
    // A person gets their own personal organization so multi-tenant RLS applies
    // uniformly to every principal.
    return this.register(
      'person',
      dto.email,
      dto.password,
      dto.displayName,
      dto.displayName,
      dto.legalAcceptances,
      context,
    );
  }

  private async register(
    accountType: AccountType,
    email: string,
    password: string,
    displayName: string,
    organizationName: string,
    legalAcceptances: LegalAcceptanceItem[] | undefined,
    context: LegalRequestContext,
  ): Promise<AuthSession> {
    const normalizedEmail = email.trim().toLowerCase();
    // Autorización previa (Ley 1581 art. 9): sin los documentos obligatorios en
    // su versión vigente no se guarda ningún dato de la cuenta.
    const acceptances = this.legal.assertAcceptances(
      legalAcceptances,
      requiredLegalDocuments(accountType),
    );

    const existing = await this.prisma.authCredential.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await this.passwords.hash(password);
    const organizationId = randomUUID();
    const userId = randomUUID();

    // One transaction, scoped to the new org so the RLS WITH CHECK on `users`
    // accepts the insert. `organizations` and the auth tables are not tenant-
    // scoped, but writing them inside the same transaction is fine.
    await this.prisma.withOrgContext(organizationId, async (tx) => {
      // R2-1 (AF-023): a new ORGANIZATION starts as a draft until the platform
      // approves it. Since 2026-12-14 its portal and animals are public anyway
      // (ORGANIZATION_PUBLIC_STATUSES); approval only gates money. A person's
      // personal organization has nothing to review.
      await tx.organization.create({
        data: {
          id: organizationId,
          name: organizationName,
          status:
            accountType === 'organization' ? OrganizationStatus.Draft : OrganizationStatus.Approved,
        },
      });
      await tx.user.create({
        data: { id: userId, organizationId, accountType, email: normalizedEmail, displayName },
      });
      await tx.authCredential.create({
        data: { userId, organizationId, accountType, email: normalizedEmail, passwordHash },
      });
      if (accountType === 'organization') {
        // The registrant is the legal representative → Owner of the new org, the
        // organization's top authority. Written in the SAME transaction (under the
        // new org's RLS context) so a failure rolls back org + user + credential:
        // an organization is never left without an Owner. A Person keeps its
        // personal organization without a role (unchanged from T-011).
        await tx.userRole.create({
          data: { organizationId, userId, role: Role.Owner },
        });
        // S2-04A: preload the common breed catalog for the new org (a Person's
        // personal organization never manages animals, so it's skipped). Each
        // org's rows stay independent afterward — the org may edit/remove them.
        await tx.animalBreed.createMany({
          data: DEFAULT_ANIMAL_BREEDS.map((breed) => ({
            organizationId,
            species: breed.species,
            name: breed.name,
          })),
          skipDuplicates: true,
        });
        // Publicar sin esperar (2026-12-14): la dirección del portal nace con la
        // cuenta, a partir del nombre, para que la organización tenga un link
        // que compartir desde el primer minuto. Editable luego en su perfil.
        await assignInitialPortalSlug(tx, organizationId, organizationName);
      }
      // Prueba de la autorización, en la MISMA transacción que la cuenta: no
      // existe cuenta sin su aceptación registrada, ni aceptación sin cuenta.
      await this.legal.recordWithTx(tx, {
        organizationId,
        actorUserId: userId,
        subject: { type: 'user', userId },
        items: acceptances,
        channel: 'registration',
        context,
      });
    });
    await this.legal.notifyAcceptance(normalizedEmail, acceptances);
    // run-final M5: the address is not trusted until its owner opens the link.
    await this.sendEmailVerification(userId, organizationId, normalizedEmail);

    const user: AuthenticatedUser = {
      id: userId,
      email: normalizedEmail,
      displayName,
      accountType,
      organizationId,
    };
    const tokens = await this.tokens.issueTokens({
      userId,
      organizationId,
      accountType,
      email: normalizedEmail,
    });
    return { user, tokens };
  }

  /** Build the client-facing principal, folding in the tenant-scoped profile's
   *  optional fields (T-Google-SignIn) — the single place every auth flow
   *  (password login, Google Sign-In, `/auth/me`) shapes an AuthenticatedUser. */
  private toAuthenticatedUser(
    principal: { id: string; email: string; accountType: AccountType; organizationId: string },
    profile?: {
      displayName?: string | null;
      phone?: string | null;
      documentId?: string | null;
      address?: string | null;
    } | null,
  ): AuthenticatedUser {
    return {
      id: principal.id,
      email: principal.email,
      displayName: profile?.displayName ?? principal.email,
      accountType: principal.accountType,
      organizationId: principal.organizationId,
      phone: profile?.phone ?? undefined,
      documentId: profile?.documentId ?? undefined,
      address: profile?.address ?? undefined,
    };
  }

  async login(dto: LoginDto): Promise<AuthSession> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const credential = await this.prisma.authCredential.findUnique({
      where: { email: normalizedEmail },
    });

    // Always run a hash comparison (dummy hash when the user is unknown) so
    // response timing does not reveal whether the email exists.
    const passwordOk = await this.passwords.verify(
      dto.password,
      credential?.passwordHash ?? PasswordService.DUMMY_HASH,
    );
    if (!credential || !passwordOk) {
      throw new UnauthorizedException('Invalid credentials');
    }
    // AF-026: a legacy (bcrypt) hash is upgraded to Argon2id right after a
    // successful sign-in — the only moment the plaintext is available.
    if (this.passwords.needsRehash(credential.passwordHash)) {
      await this.prisma.authCredential.update({
        where: { id: credential.id },
        data: { passwordHash: await this.passwords.hash(dto.password) },
      });
    }

    const accountType = credential.accountType as AccountType;
    // Read the tenant-scoped profile (display name) under the user's org context.
    const profile = await this.prisma.withOrgContext(credential.organizationId, (tx) =>
      tx.user.findUnique({ where: { id: credential.userId } }),
    );

    const user = this.toAuthenticatedUser(
      {
        id: credential.userId,
        email: credential.email,
        accountType,
        organizationId: credential.organizationId,
      },
      profile,
    );
    const tokens = await this.tokens.issueTokens({
      userId: credential.userId,
      organizationId: credential.organizationId,
      accountType,
      email: credential.email,
    });
    return { user, tokens };
  }

  /**
   * Resolve the full authenticated principal for `GET /auth/me`. The access
   * token carries no display name, so it is read from the tenant-scoped `users`
   * profile under the principal's own organization context (RLS-safe — only the
   * caller's own org is visible). Falls back to the email if the profile row is
   * missing, so the AuthenticatedUser contract shape is always satisfied.
   */
  async getAuthenticatedUser(principal: RequestUser): Promise<AuthenticatedUser> {
    const profile = await this.prisma.withOrgContext(principal.organizationId, (tx) =>
      tx.user.findUnique({ where: { id: principal.id } }),
    );
    const credential = await this.prisma.authCredential.findUnique({
      where: { userId: principal.id },
      select: { emailVerifiedAt: true },
    });
    return {
      ...this.toAuthenticatedUser(principal, profile),
      emailVerified: !!credential?.emailVerifiedAt,
    };
  }

  /**
   * Google Sign-In (T-Google-SignIn, `POST /auth/google`): verifies the ID
   * token via IdentityPort, then AUTO-LINKS by email to an existing
   * AuthCredential (regardless of whether it was originally created with a
   * password or with Google; the first link invalidates the old password,
   * AF-N02) — or, the first time, creates a lightweight
   * Person account (NEVER an Organization; registering one stays the long
   * NIT/legal-representative form). Ends the SAME way as password login/
   * register: a fresh AuthSession (access + refresh JWT pair) — Google
   * Sign-In is a different FRONT DOOR into the exact same session type, not a
   * separate kind of session.
   */
  async googleSignIn(dto: GoogleSignInInput): Promise<AuthSession> {
    let claims: Awaited<ReturnType<IdentityPort['verifyGoogleIdToken']>>;
    try {
      claims = await this.identity.verifyGoogleIdToken(dto.idToken);
    } catch (error) {
      // Keep deliberate HTTP answers as-is (the `disabled` adapter answers
      // 404 so production looks like the route does not exist).
      if (error instanceof HttpException) throw error;
      // A forged, expired or malformed token is the caller's problem (401),
      // not a server fault: answering 500 hides real outages in the error
      // rate and tells the client to retry something that will never pass.
      // The adapter already logs the verification detail.
      throw new UnauthorizedException('Invalid Google sign-in token.');
    }
    if (!claims.emailVerified) {
      // Auto-link trusts `claims.email` to enter an EXISTING account by
      // email match alone — that is only safe when the provider itself
      // vouches the caller controls that mailbox. An unverified email must
      // never reach the lookup below (for either auto-link or account
      // creation), or this becomes an account-takeover vector.
      throw new UnauthorizedException('Google account email is not verified.');
    }
    const normalizedEmail = claims.email.trim().toLowerCase();

    const existing = await this.prisma.authCredential.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      // Auto-link: enter the existing account, whatever its accountType or
      // original authProvider — Google never changes who the account is.
      if (existing.googleSub && existing.googleSub !== claims.sub) {
        // Another Google identity already owns this account (e.g. a recycled
        // address): never let a second one in by email alone.
        throw new UnauthorizedException('Invalid Google sign-in token.');
      }
      if (!existing.googleSub) {
        // AF-N02 (pre-hijacking): password registration never proves the
        // mailbox, so whoever registered this email first may not be its
        // owner. Google just proved the caller owns it: on this FIRST link the
        // old password stops working (the owner can set a new one with
        // "Olvidé mi contraseña", which also proves the mailbox) and
        // `issueTokens` below closes every other session. The devices that
        // were subscribed to push notices are dropped too: they may be the
        // previous holder's, and would keep receiving this person's notices.
        const passwordHash = await this.passwords.hash(randomBytes(32).toString('hex'));
        let reclaim: UnprovenReclaim | null = null;
        await this.prisma.withOrgContext(existing.organizationId, async (tx) => {
          await tx.authCredential.update({
            where: { id: existing.id },
            // RA-01: the previous holder's still-valid access tokens die now.
            data: {
              googleSub: claims.sub,
              authProvider: 'google',
              passwordHash,
              sessionsRevokedAt: new Date(),
              emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
            },
          });
          await tx.pushSubscription.deleteMany({ where: { userId: existing.userId } });
          // Auditoría run-4 F6: pending reset links of the previous holder stop working.
          await tx.passwordResetToken.updateMany({
            where: { userId: existing.userId, usedAt: null },
            data: { usedAt: new Date() },
          });
          // Run-final V3: first proof of a never-verified mailbox.
          reclaim = await this.resetUnprovenAuthority(tx, existing);
        });
        await this.audit.record({
          organizationId: existing.organizationId,
          actorUserId: existing.userId,
          action: 'auth.google_linked',
          entityType: 'user',
          entityId: existing.userId,
          metadata: {
            previousProvider: existing.authProvider,
            passwordInvalidated: true,
            ...(reclaim ? { unverifiedReclaim: reclaim } : {}),
          },
        });
      }
      const accountType = existing.accountType as AccountType;
      const profile = await this.prisma.withOrgContext(existing.organizationId, (tx) =>
        tx.user.findUnique({ where: { id: existing.userId } }),
      );
      const user = this.toAuthenticatedUser(
        {
          id: existing.userId,
          email: existing.email,
          accountType,
          organizationId: existing.organizationId,
        },
        profile,
      );
      const tokens = await this.tokens.issueTokens({
        userId: existing.userId,
        organizationId: existing.organizationId,
        accountType,
        email: existing.email,
      });
      return { user, tokens, isNewAccount: false };
    }

    // First time: create a lightweight PERSON account. The password hash is a
    // random, unguessable value — never usable to log in with a password (this
    // account only ever authenticates via Google) — but stored the SAME way as
    // a real password so `passwordHash` stays a plain required column with no
    // separate "no password" state to model.
    const passwordHash = await this.passwords.hash(randomBytes(32).toString('hex'));
    const organizationId = randomUUID();
    const userId = randomUUID();
    const displayName = claims.name.trim() || normalizedEmail;

    await this.prisma.withOrgContext(organizationId, async (tx) => {
      await tx.organization.create({
        data: { id: organizationId, name: displayName, status: OrganizationStatus.Approved },
      });
      await tx.user.create({
        data: {
          id: userId,
          organizationId,
          accountType: 'person',
          email: normalizedEmail,
          displayName,
        },
      });
      await tx.authCredential.create({
        data: {
          userId,
          organizationId,
          accountType: 'person',
          email: normalizedEmail,
          passwordHash,
          authProvider: 'google',
          googleSub: claims.sub,
          // Google vouched for the mailbox (`email_verified`, checked above).
          emailVerifiedAt: new Date(),
        },
      });
      await this.audit.recordWithTx(tx, {
        organizationId,
        actorUserId: userId,
        action: 'auth.google_signup',
        entityType: 'user',
        entityId: userId,
      });
    });

    const user = this.toAuthenticatedUser({
      id: userId,
      email: normalizedEmail,
      accountType: 'person',
      organizationId,
    });
    const tokens = await this.tokens.issueTokens({
      userId,
      organizationId,
      accountType: 'person',
      email: normalizedEmail,
    });
    return { user, tokens, isNewAccount: true };
  }

  /**
   * Profile-completion gate (T-Google-SignIn, business rule #3): a Person
   * fills in `phone`/`documentId`/`address` here — each field independently
   * optional, so a caller only sends what's still missing. Read back via
   * `requireCompleteProfile` (core/auth/require-complete-profile.ts) before
   * donating/apadrinar, requesting an adoption, or enrolling as a volunteer.
   */
  async completeProfile(actor: RequestUser, dto: CompleteProfileInput): Promise<AuthenticatedUser> {
    const profile = await this.prisma.withOrgContext(actor.organizationId, (tx) =>
      tx.user.update({
        where: { id: actor.id },
        data: {
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.documentId !== undefined ? { documentId: dto.documentId } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
        },
      }),
    );
    await this.audit.record({
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      action: 'user.profile_completed',
      entityType: 'user',
      entityId: actor.id,
      // Never the actual values (Ley 1581) — only which fields were touched.
      metadata: { fields: Object.keys(dto) },
    });
    return this.toAuthenticatedUser(actor, profile);
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    return this.tokens.rotate(refreshToken);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }

  /**
   * Step 1 of recovery (RF05): create a short-lived, single-use, HASHED reset
   * token and email a clickable link to it through the simulable NotificationPort.
   * Always resolves — never reveals whether the email exists — and NEVER logs the
   * token or the link (Ley 1581). The DB stores only the SHA-256 hash of the
   * token; the raw token lives only inside the emailed link.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const credential = await this.prisma.authCredential.findUnique({
      where: { email: normalizedEmail },
    });
    if (!credential) {
      return;
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    // Persist the token and audit the request atomically, under the user's org
    // context so the tenant-scoped audit_log WITH CHECK accepts the row.
    await this.prisma.withOrgContext(credential.organizationId, async (tx) => {
      await tx.passwordResetToken.create({
        data: {
          userId: credential.userId,
          tokenHash,
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
      });
      await this.audit.recordWithTx(tx, {
        organizationId: credential.organizationId,
        actorUserId: credential.userId,
        action: 'password_reset.requested',
        entityType: 'user',
        entityId: credential.userId,
      });
    });

    const resetLink = buildPasswordResetLink(this.webBaseUrl, token);
    await this.notifications.send({
      to: normalizedEmail,
      // Branded, superadmin-editable copy (required event: can't be disabled);
      // subject/body below are the plain fallback.
      template: { event: 'auth.password_reset', data: { enlace: resetLink } },
      subject: 'Restablece tu contraseña de AdoptaFácil',
      body:
        'Hola,\n\n' +
        'Recibimos una solicitud para restablecer tu contraseña de AdoptaFácil.\n' +
        'Abre este enlace para crear una nueva contraseña (el enlace caduca en 1 hora):\n\n' +
        `${resetLink}\n\n` +
        'Si no solicitaste este cambio, ignora este correo: tu contraseña seguirá igual.',
    });
    // Recipient/token/link are NEVER logged — only that a request was processed.
    this.logger.log('Password reset requested for a user (link delivered via notification port)');
  }

  /**
   * Step 2 of recovery (RF05): consume the single-use token from the emailed link
   * and set the new password. Validates the token (exists, not expired, not used)
   * → on any failure a GENERIC error (never says which condition failed). On
   * success, atomically: marks the token used (single-use), rewrites the password
   * hash, revokes ALL active refresh tokens (a reset means "I recovered my
   * account" — old sessions must fall), and audits the completion. The password
   * strength policy is enforced upstream by the same schema as registration.
   */
  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(INVALID_RESET_TOKEN);
    }
    const credential = await this.prisma.authCredential.findUnique({
      where: { userId: record.userId },
    });
    if (!credential) {
      throw new BadRequestException(INVALID_RESET_TOKEN);
    }

    // Hash BEFORE the transaction so the (CPU-bound) bcrypt cost is not held
    // inside the DB transaction.
    const passwordHash = await this.passwords.hash(newPassword);

    await this.prisma.withOrgContext(credential.organizationId, async (tx) => {
      // Single-use: atomically claim the token (usedAt was null). If another
      // concurrent request already consumed it, count is 0 → reject generically.
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(INVALID_RESET_TOKEN);
      }
      // Run-5 H1: opening the reset link is the first proof of this mailbox
      // when it was never verified, the same as linking Google: whatever the
      // previous holder planted (pending invitations, Mercado Pago) is reset.
      const reclaim = await this.resetUnprovenAuthority(tx, credential);
      await tx.authCredential.update({
        where: { userId: credential.userId },
        // RA-01: access tokens issued before the reset stop working at once.
        // run-final M5: opening the emailed link proves the mailbox.
        data: {
          passwordHash,
          sessionsRevokedAt: new Date(),
          emailVerifiedAt: credential.emailVerifiedAt ?? new Date(),
        },
      });
      // Auditoría run-4 F6: every OTHER pending reset link dies with this one
      // (an older link must not be able to undo the owner's new password).
      await tx.passwordResetToken.updateMany({
        where: { userId: credential.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      // Revoke every active session: recovering the account invalidates any
      // refresh token that might be in someone else's hands.
      await tx.refreshToken.updateMany({
        where: { userId: credential.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // Same for push: a device subscribed by whoever held the account keeps
      // no access to this person's notices after the recovery.
      await tx.pushSubscription.deleteMany({ where: { userId: credential.userId } });
      await this.audit.recordWithTx(tx, {
        organizationId: credential.organizationId,
        actorUserId: credential.userId,
        action: 'password_reset.completed',
        entityType: 'user',
        entityId: credential.userId,
        ...(reclaim ? { metadata: { unverifiedReclaim: reclaim } } : {}),
      });
    });
    // Never log the token or the new password.
    this.logger.log('Password reset completed for a user (sessions revoked)');
  }

  /**
   * run-final M5: `POST /auth/email-verification` — the signed-in owner asks
   * for a new link. Nothing is sent when the address is already verified.
   */
  async requestEmailVerification(actor: RequestUser): Promise<{ alreadyVerified: boolean }> {
    const credential = await this.prisma.authCredential.findUnique({
      where: { userId: actor.id },
      select: { email: true, emailVerifiedAt: true, organizationId: true },
    });
    if (!credential) throw new UnauthorizedException();
    if (credential.emailVerifiedAt) return { alreadyVerified: true };
    await this.sendEmailVerification(actor.id, credential.organizationId, credential.email);
    return { alreadyVerified: false };
  }

  /**
   * run-final M5: `POST /auth/email-verification/confirm` — consume the
   * single-use link. A missing, expired, used or foreign token gets the same
   * generic error. Verifies only the address the link was sent to.
   */
  async confirmEmailVerification(actor: RequestUser, token: string): Promise<void> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const record = await this.prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
    // Run-5 H1: the link only confirms for whoever is signed in to THIS
    // account. Opened by the real owner of a squatted address (who does not
    // know the squatter's password), it does nothing: they recover the
    // account with "Olvidé mi contraseña" or Google, which reset what the
    // squatter planted. Otherwise the click would vouch for the squatter.
    if (
      !record ||
      record.userId !== actor.id ||
      record.usedAt ||
      record.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException(INVALID_VERIFICATION_TOKEN);
    }
    const credential = await this.prisma.authCredential.findUnique({
      where: { userId: record.userId },
    });
    if (!credential) throw new BadRequestException(INVALID_VERIFICATION_TOKEN);
    await this.prisma.withOrgContext(credential.organizationId, async (tx) => {
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw new BadRequestException(INVALID_VERIFICATION_TOKEN);
      if (!credential.emailVerifiedAt) {
        await tx.authCredential.update({
          where: { id: credential.id },
          data: { emailVerifiedAt: new Date() },
        });
      }
      await this.audit.recordWithTx(tx, {
        organizationId: credential.organizationId,
        actorUserId: credential.userId,
        action: 'auth.email_verified',
        entityType: 'user',
        entityId: credential.userId,
      });
    });
  }

  /**
   * Run-final V3 / run-5 H1: the FIRST time a never-verified organization
   * mailbox is proven (Google link or password-reset link), whoever held the
   * account before may have planted authority in the organization. What can
   * move money or bring people in is reset: pending invitations are revoked
   * and the Mercado Pago connection is removed (the owner reconnects their own
   * account in a minute). Everyone else in the team leaves (run-8 R8-03, see
   * below). Invited members are verified when they accept (they opened the
   * emailed invitation), so this only reaches the account that registered the
   * organization (run-5 H4).
   */
  private async resetUnprovenAuthority(
    tx: Prisma.TransactionClient,
    credential: {
      userId: string;
      emailVerifiedAt: Date | null;
      accountType: string;
      organizationId: string;
    },
  ): Promise<UnprovenReclaim | null> {
    if (credential.emailVerifiedAt || credential.accountType !== 'organization') return null;
    const invitations = await tx.organizationInvitation.updateMany({
      where: { organizationId: credential.organizationId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const connection = await tx.organizationMercadoPagoConnection.deleteMany({
      where: { organizationId: credential.organizationId },
    });
    // Run-6 R6-01 / run-8 R8-03: an unproven account cannot bring anyone in
    // (no invitation, role or signer without a proven mailbox), so everyone
    // else in the team, whatever their role, could only have been planted by
    // whoever held the account. They all leave: roles, express permissions,
    // signer designations and sessions. The real owner invites back whoever
    // deserves it. Their accounts and history stay (the audit names them).
    const now = new Date();
    const others = await tx.userRole.findMany({
      where: { organizationId: credential.organizationId, userId: { not: credential.userId } },
      select: { userId: true, role: true },
    });
    const privilegedMembersDemoted = new Set(
      others
        .filter((r) => r.role === Role.Owner || r.role === Role.Administrator)
        .map((r) => r.userId),
    ).size;
    const signers = await tx.orgSignerDesignation.findMany({
      where: {
        organizationId: credential.organizationId,
        revokedAt: null,
        userId: { not: credential.userId },
      },
      select: { id: true, userId: true },
    });
    const plantedUserIds = [
      ...new Set([...others.map((r) => r.userId), ...signers.map((d) => d.userId)]),
    ];
    if (signers.length > 0) {
      await tx.orgSignerDesignation.updateMany({
        where: { id: { in: signers.map((d) => d.id) } },
        data: { revokedAt: now, revokedByUserId: credential.userId },
      });
    }
    if (plantedUserIds.length > 0) {
      await tx.userRole.deleteMany({
        where: { organizationId: credential.organizationId, userId: { in: plantedUserIds } },
      });
      await tx.memberPermissionGrant.deleteMany({
        where: { organizationId: credential.organizationId, userId: { in: plantedUserIds } },
      });
      await tx.refreshToken.deleteMany({ where: { userId: { in: plantedUserIds } } });
      await tx.authCredential.updateMany({
        where: { userId: { in: plantedUserIds } },
        data: { sessionsRevokedAt: now },
      });
    }
    return {
      invitationsRevoked: invitations.count,
      mercadopagoDisconnected: connection.count > 0,
      privilegedMembersDemoted,
      membersRemoved: plantedUserIds.length,
      signersRevoked: signers.length,
    };
  }

  /** Best-effort: never fails registration (the owner can ask again). */
  private async sendEmailVerification(
    userId: string,
    organizationId: string,
    email: string,
  ): Promise<void> {
    try {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      await this.prisma.withOrgContext(organizationId, (tx) =>
        tx.emailVerificationToken.create({
          data: {
            userId,
            tokenHash,
            expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
          },
        }),
      );
      const link = buildEmailVerificationLink(this.webBaseUrl, token);
      await this.notifications.send({
        to: email,
        subject: 'Confirma tu correo en AdoptaFácil',
        body:
          'Hola,\n\n' +
          'Abre este enlace para confirmar que este correo es tuyo (caduca en 48 horas):\n\n' +
          `${link}\n\n` +
          'Si no creaste una cuenta en AdoptaFácil, alguien registró tu correo. Recupérala con ' +
          '"Olvidé mi contraseña" en la página de inicio de sesión: así la cuenta queda en tus manos.',
      });
    } catch (error) {
      // Never the token, the link or the address in the log.
      this.logger.warn(`No se pudo enviar la verificación de correo: ${(error as Error).message}`);
    }
  }
}
