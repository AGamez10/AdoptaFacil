import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import {
  CoffeeShippingService,
  coffeeParcel,
  coffeeTrackingUrl,
  destinationKey,
} from './coffee-shipping.service';
import type { SkydropxClient } from './skydropx.client';

const ENV: Record<string, unknown> = {
  SKYDROPX_CLIENT_SECRET: 'secret',
  SKYDROPX_ORIGIN_STREET: 'Calle 10 # 20-30',
  SKYDROPX_ORIGIN_CITY: 'Medellín',
  SKYDROPX_ORIGIN_DEPARTMENT: 'Antioquia',
  SKYDROPX_ORIGIN_PHONE: '3001234567',
  SKYDROPX_ORIGIN_EMAIL: 'cafe@adoptafacil.org',
  SKYDROPX_ORIGIN_NAME: 'AdoptaFácil',
  SKYDROPX_ORIGIN_COMPANY: 'AdoptaFácil',
  SKYDROPX_PARCEL_CM: '25x18x10',
  SKYDROPX_PACKAGING_GRAMS: 150,
  SKYDROPX_AUTO_LABEL: true,
  SKYDROPX_WEBHOOK_TOKEN: 'x'.repeat(32),
  WEB_BASE_URL: 'https://adoptafacil.org',
};
const config = { get: (key: string) => ENV[key] } as unknown as ConfigService<Env, true>;

const LOT = '0b0f3c0e-1111-4c2a-9c3e-1234567890ab';

function service(
  quoteRates: Array<{
    id: string;
    carrier: string;
    service: string;
    days: number | null;
    totalCop: number;
  }>,
) {
  const skydropx = {
    isConfigured: () => true,
    quote: jest.fn().mockResolvedValue({ id: 'q1', rates: quoteRates }),
  } as unknown as SkydropxClient;
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ owner: 'team' }]),
    withOrgContext: jest.fn((_org: string, fn: (tx: unknown) => unknown) =>
      fn({
        coffeeLot: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            salePriceCop: 38000,
            product: { presentationGrams: 250 },
          }),
        },
      }),
    ),
  };
  return {
    svc: new CoffeeShippingService(prisma as never, {} as never, skydropx, {} as never, config),
    skydropx,
  };
}

describe('CoffeeShippingService', () => {
  it('builds the box for the bags (grows every 2 bags) and rounds the weight up', () => {
    expect(coffeeParcel(1, 250, '25x18x10', 150)).toEqual({
      length: 25,
      width: 18,
      height: 10,
      weight: 0.4,
    });
    expect(coffeeParcel(3, 500, '25x18x10', 150)).toEqual({
      length: 25,
      width: 18,
      height: 20,
      weight: 1.7,
    });
  });

  it('ties the destination key to department, city and postal code, ignoring accents and case', () => {
    expect(destinationKey('Bogotá D.C.', ' Bogotá ')).toBe(destinationKey('bogota d c', 'BOGOTA'));
    expect(destinationKey('Antioquia', 'Medellín')).not.toBe(
      destinationKey('Antioquia', 'Envigado'),
    );
    expect(destinationKey('Antioquia', 'Medellín', '050021')).not.toBe(
      destinationKey('Antioquia', 'Medellín'),
    );
  });

  it('fills the tracking page template', () => {
    expect(coffeeTrackingUrl('https://rastreo.example.com/?guia={tracking}', 'AB 1')).toBe(
      'https://rastreo.example.com/?guia=AB%201',
    );
    expect(coffeeTrackingUrl(undefined, 'X')).toBeNull();
  });

  it('quotes one option per carrier/service, flags cheapest and fastest, and signs the price', async () => {
    const { svc } = service([
      { id: 'a', carrier: 'interrapidisimo', service: 'Mensajería', days: 3, totalCop: 12000 },
      { id: 'b', carrier: 'interrapidisimo', service: 'Mensajería', days: 3, totalCop: 13000 },
      { id: 'c', carrier: 'coordinadora', service: 'Express', days: 1, totalCop: 19000 },
    ]);
    expect(svc.isEnabled()).toBe(true);
    const quote = await svc.quote('abcdefgh', {
      lotId: LOT,
      quantity: 2,
      city: 'Bogotá',
      department: 'Bogotá D.C.',
    });
    expect(quote.options.map((o) => [o.carrier, o.priceCop, o.cheapest, o.fastest])).toEqual([
      ['interrapidisimo', 12000, true, false],
      ['coordinadora', 19000, false, true],
    ]);
    const dest = destinationKey('Bogotá D.C.', 'Bogotá');
    expect(
      svc.verifyQuoteToken(quote.options[0].quoteToken, { lotId: LOT, quantity: 2, dest }),
    ).toEqual({
      rateId: 'a',
      priceCop: 12000,
      carrier: 'interrapidisimo',
      service: 'Mensajería',
      days: 3,
    });
  });

  it('fills the postal codes from the cities (buyer and warehouse) and declares the value', async () => {
    const { svc, skydropx } = service([
      { id: 'a', carrier: 'tcc', service: 'Normal', days: 2, totalCop: 15000 },
    ]);
    await svc.quote('abcdefgh', {
      lotId: LOT,
      quantity: 2,
      city: 'Bogotá',
      department: 'Bogotá D.C.',
    });
    const [from, to, , declared] = (skydropx.quote as jest.Mock).mock.calls[0];
    expect(from.postal_code).toBe('050001');
    expect(to.postal_code).toBe('110111');
    expect(declared).toBe(76000);
  });

  it('rejects a quote token used for another city, other bags or a tampered price', async () => {
    const { svc } = service([
      { id: 'a', carrier: 'tcc', service: 'Normal', days: 2, totalCop: 15000 },
    ]);
    const { options } = await svc.quote('abcdefgh', {
      lotId: LOT,
      quantity: 1,
      city: 'Cali',
      department: 'Valle del Cauca',
    });
    const token = options[0].quoteToken;
    const dest = destinationKey('Valle del Cauca', 'Cali');
    expect(() =>
      svc.verifyQuoteToken(token, {
        lotId: LOT,
        quantity: 1,
        dest: destinationKey('Valle del Cauca', 'Palmira'),
      }),
    ).toThrow(/venció o no corresponde/);
    expect(() => svc.verifyQuoteToken(token, { lotId: LOT, quantity: 2, dest })).toThrow();
    const [body, mac] = token.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...claims, price: 1 })).toString('base64url');
    expect(() =>
      svc.verifyQuoteToken(`${forged}.${mac}`, { lotId: LOT, quantity: 1, dest }),
    ).toThrow();
  });

  it('hides the webhook unless the URL token matches', async () => {
    const { svc } = service([]);
    await expect(svc.applyWebhook({ path: 'wrong' }, {})).rejects.toThrow();
    await expect(svc.applyWebhook({ authorization: 'Bearer wrong' }, {})).rejects.toThrow();
    await expect(svc.applyWebhook({ path: 'x'.repeat(32) }, { data: {} })).resolves.toEqual({
      applied: 0,
    });
    await expect(
      svc.applyWebhook({ authorization: `Bearer ${'x'.repeat(32)}` }, { data: {} }),
    ).resolves.toEqual({ applied: 0 });
  });
});
