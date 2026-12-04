import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import { CoffeeCheckoutClient, type CoffeeCheckoutFetch } from './coffee-checkout.client';

const config = {
  get: (key: string) => (key === 'MERCADOPAGO_PLATFORM_ACCESS_TOKEN' ? 'APP_USR-x' : undefined),
} as unknown as ConfigService<Env, true>;

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('CoffeeCheckoutClient (run-final V1)', () => {
  it('maps who collected the payment, as number or as collector.id', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(json({ id: 1, collector_id: 700100200, live_mode: true }))
      .mockReturnValueOnce(json({ id: 2, collector: { id: '42' } }))
      .mockReturnValueOnce(json({ id: 3 }));
    const client = new CoffeeCheckoutClient(config, fetchFn as unknown as CoffeeCheckoutFetch);
    expect((await client.getPayment('1')).collectorId).toBe('700100200');
    expect((await client.getPayment('2')).collectorId).toBe('42');
    const missing = await client.getPayment('3');
    expect(missing.collectorId).toBeNull();
    expect(missing.liveMode).toBeNull();
  });

  it('reads the platform account id once from /users/me and retries after a failure', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(json({}, 503))
      .mockReturnValueOnce(json({ id: 700100200 }));
    const client = new CoffeeCheckoutClient(config, fetchFn as unknown as CoffeeCheckoutFetch);
    await expect(client.platformUserId()).rejects.toThrow(/503/);
    expect(await client.platformUserId()).toBe('700100200');
    expect(await client.platformUserId()).toBe('700100200');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(String(fetchFn.mock.calls[1][0])).toMatch(/\/users\/me$/);
  });
});
