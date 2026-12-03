import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AccessTokenClaims } from '@adoptafacil/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedRequest } from './auth.types';
import { assertSessionNotRevoked } from './membership';

/**
 * Like {@link JwtAuthGuard} but never gates access: it ALWAYS returns `true`.
 * A valid `Authorization: Bearer <token>` still populates `request.user` (so a
 * logged-in donor's donation links to their account, same as today); a
 * missing, malformed, or invalid/expired token just leaves `request.user`
 * unset instead of throwing.
 *
 * Purpose-built for the guest-checkout requirement (donating must never
 * require an account/login): `POST /donations` uses this in place of
 * `JwtAuthGuard` so a guest can still donate while an authenticated donor
 * keeps getting linked. There is no `@Public()` decorator in this codebase —
 * the existing pattern for a real-but-unauthenticated route is simply "no
 * guard" (e.g. `POST /donations/webhook`) — but THIS route needs the "maybe
 * authenticated" middle ground that no existing guard covers, hence this one.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return true;
    }
    try {
      const claims = this.jwt.verify<AccessTokenClaims>(header.slice('Bearer '.length));
      // Run-final B8 (RA-01): a token revoked by a password reset, first
      // Google link or second-factor reset never acts as the account here
      // either; the request goes on as a guest.
      await assertSessionNotRevoked(
        this.prisma,
        claims.sub,
        (claims as { iat?: number }).iat,
        claims.iat_ms,
      );
      request.user = {
        id: claims.sub,
        organizationId: claims.org,
        accountType: claims.typ,
        email: claims.email,
        mfaAt: typeof claims.mfa_at === 'number' ? claims.mfa_at : undefined,
      };
    } catch {
      // Invalid/expired/revoked token on a route that never requires one:
      // proceed as a guest rather than rejecting the request.
    }
    return true;
  }
}
