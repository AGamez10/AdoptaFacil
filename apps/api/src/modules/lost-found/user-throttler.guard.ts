import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Límite por CUENTA, no por IP. En Colombia muchos celulares salen a internet
 * por la misma IP del operador (CGNAT): un límite por IP bloquearía a vecinos
 * que buscan a sus animales la misma noche. Va DESPUÉS de JwtAuthGuard, que
 * deja `request.user`; sin sesión cae a la IP.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as { id?: string } | undefined;
    if (user?.id) return `user:${user.id}`;
    return super.getTracker(req);
  }
}
