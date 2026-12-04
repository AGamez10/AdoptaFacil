import type { Redis } from 'ioredis';
import type { AuditService } from '../../audit/audit.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PasswordService } from '../password.service';
import type { TokenService } from '../token.service';
import { MfaService } from './mfa.service';

describe('MfaService.resetFactor', () => {
  it('run-final B10: a four-eyes reset also cuts the live access tokens (sessions_revoked_at)', async () => {
    const deleteMany = jest.fn(async () => ({ count: 1 }));
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const revokeAllSessions = jest.fn(async () => undefined);
    const prisma = {
      authMfaFactor: { deleteMany },
      authCredential: { updateMany },
    } as unknown as PrismaService;
    const service = new (MfaService as unknown as new (...args: unknown[]) => MfaService)(
      prisma,
      { revokeAllSessions } as unknown as TokenService,
      {} as PasswordService,
      {} as AuditService,
      { del: jest.fn(async () => 1) } as unknown as Redis,
      {},
      Buffer.alloc(32),
      {},
    );
    const before = Date.now();
    await expect(service.resetFactor('staff-1')).resolves.toBe(true);
    expect(revokeAllSessions).toHaveBeenCalledWith('staff-1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { userId: 'staff-1' },
      data: { sessionsRevokedAt: expect.any(Date) },
    });
    const [[call]] = updateMany.mock.calls as unknown as [[{ data: { sessionsRevokedAt: Date } }]];
    expect(call.data.sessionsRevokedAt.getTime()).toBeGreaterThanOrEqual(before);
  });
});
