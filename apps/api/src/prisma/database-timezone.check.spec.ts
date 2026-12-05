import type { PrismaService } from './prisma.service';
import { DatabaseTimezoneCheck } from './database-timezone.check';

function checkWith(result: unknown): DatabaseTimezoneCheck {
  const $queryRaw = jest.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return new DatabaseTimezoneCheck({ $queryRaw } as unknown as PrismaService);
}

describe('DatabaseTimezoneCheck (run-8, R6-04)', () => {
  const env = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = env;
  });

  it('refuses to start in production when the database is not in UTC', async () => {
    process.env.NODE_ENV = 'production';
    await expect(
      checkWith([{ name: 'America/Bogota', utc: false }]).onApplicationBootstrap(),
    ).rejects.toThrow(/America\/Bogota/);
  });

  it('starts with UTC (any alias), and only warns outside production', async () => {
    process.env.NODE_ENV = 'production';
    await expect(
      checkWith([{ name: 'Etc/UTC', utc: true }]).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
    process.env.NODE_ENV = 'development';
    await expect(
      checkWith([{ name: 'America/Bogota', utc: false }]).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });

  it('a database that is not up yet does not stop the boot', async () => {
    process.env.NODE_ENV = 'production';
    await expect(checkWith(new Error('down')).onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
