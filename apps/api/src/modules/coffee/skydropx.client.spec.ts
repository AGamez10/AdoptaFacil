import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import {
  normalizeShipmentStatus,
  parseQuotation,
  parseShipment,
  parseTracking,
  SkydropxClient,
  type SkydropxFetch,
  skydropxErrorDetail,
} from './skydropx.client';

const config = {
  get: (key: string) =>
    ({
      SKYDROPX_BASE_URL: 'https://sb-pro.skydropx.com',
      SKYDROPX_CLIENT_ID: 'id',
      SKYDROPX_CLIENT_SECRET: 'secret',
    })[key],
} as unknown as ConfigService<Env, true>;

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const CO = {
  country_code: 'CO' as const,
  area_level1: 'Antioquia',
  area_level2: 'Medellín',
  area_level3: 'Medellín',
};

describe('Skydropx (envíos del café)', () => {
  it('keeps only priced COP rates and rounds them up to whole pesos', () => {
    const q = parseQuotation({
      id: 'q1',
      is_completed: true,
      rates: [
        {
          id: 'r1',
          provider_name: 'interrapidisimo',
          provider_service_name: 'Mensajería',
          total: '12850.40',
          currency_code: 'COP',
          status: 'price_found_internal',
          days: 3,
        },
        {
          id: 'r2',
          provider_name: 'servientrega',
          provider_service_name: 'Estándar',
          total: null,
          status: 'no_coverage',
        },
        {
          id: 'r3',
          provider_name: 'coordinadora',
          provider_service_name: 'Express',
          total: '18000',
          currency_code: 'COP',
          status: 'price_found_external',
          days: 1,
        },
      ],
    });
    expect(q.completed).toBe(true);
    expect(q.rates).toEqual([
      { id: 'r1', carrier: 'interrapidisimo', service: 'Mensajería', days: 3, totalCop: 12851 },
      { id: 'r3', carrier: 'coordinadora', service: 'Express', days: 1, totalCop: 18000 },
    ]);
  });

  it('reads a JSON:API shipment with its package (tracking number and label)', () => {
    const s = parseShipment({
      data: {
        id: 'sh1',
        type: 'shipment',
        attributes: {
          workflow_status: 'success',
          carrier_name: 'interrapidisimo',
          master_tracking_number: null,
        },
      },
      included: [
        {
          id: 'p1',
          type: 'package',
          attributes: {
            tracking_number: '240012345678',
            label_url: 'https://labels.skydropx.com/x.pdf',
            tracking_status: 'CREATED',
          },
        },
      ],
    });
    expect(s).toEqual({
      id: 'sh1',
      workflowStatus: 'success',
      trackingNumber: '240012345678',
      carrier: 'interrapidisimo',
      labelUrl: 'https://labels.skydropx.com/x.pdf',
      status: 'label_created',
    });
  });

  it('never stores a label URL that is not https', () => {
    expect(
      parseShipment({ data: { id: 'x', attributes: { label_url: 'javascript:alert(1)' } } })
        .labelUrl,
    ).toBeNull();
  });

  it('maps Skydropx and free-text carrier statuses', () => {
    expect(normalizeShipmentStatus('IN_TRANSIT')).toBe('in_transit');
    expect(normalizeShipmentStatus('DELIVERED')).toBe('delivered');
    expect(normalizeShipmentStatus('DELIVERY_ATTEMPT')).toBe('delivery_attempt');
    expect(normalizeShipmentStatus('LAST_MILE')).toBe('last_mile');
    expect(normalizeShipmentStatus('Entregado a destinatario')).toBe('delivered');
    expect(normalizeShipmentStatus('CANCELED')).toBe('cancelled');
    expect(normalizeShipmentStatus('???')).toBeNull();
  });

  it('finds the tracking events wherever they come and sorts newest first', () => {
    const t = parseTracking({
      data: {
        attributes: {
          tracking_status: 'IN_TRANSIT',
          events: [
            { date: '2026-12-10T15:00:00Z', description: 'Recolectado', location: 'Bogotá' },
            { date: '2026-12-11T09:30:00Z', description: 'En tránsito a Medellín' },
          ],
        },
      },
    });
    expect(t.status).toBe('in_transit');
    expect(t.events.map((e) => e.description)).toEqual(['En tránsito a Medellín', 'Recolectado']);
    expect(t.events[1].location).toBe('Bogotá');
  });

  it('gets a client_credentials token once and polls the quotation until complete', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(json({ access_token: 'tok', expires_in: 7200 }))
      .mockReturnValueOnce(json({ id: 'q1', is_completed: false, rates: [] }))
      .mockReturnValueOnce(
        json({
          id: 'q1',
          is_completed: true,
          rates: [
            {
              id: 'r1',
              provider_name: 'tcc',
              provider_service_name: 'Normal',
              total: '9900',
              status: 'price_found_internal',
              days: 2,
            },
          ],
        }),
      );
    const client = new SkydropxClient(config, fetchFn as unknown as SkydropxFetch);
    client.pollDelayMs = 0;
    const q = await client.quote(
      CO,
      { ...CO, area_level1: 'Cundinamarca', area_level2: 'Bogotá' },
      { length: 25, width: 18, height: 10, weight: 0.4 },
      76000,
    );
    expect(q.rates).toHaveLength(1);
    const sent = JSON.parse(fetchFn.mock.calls[1][1].body).quotation;
    expect(sent.declared_amount).toBe(76000);
    expect(sent.parcel.declared_amount).toBe(76000);
    expect(String(fetchFn.mock.calls[0][0])).toBe('https://sb-pro.skydropx.com/api/v1/oauth/token');
    expect(String(fetchFn.mock.calls[0][1].body)).toContain('grant_type=client_credentials');
    expect(String(fetchFn.mock.calls[1][0])).toMatch(/\/api\/v1\/quotations$/);
    expect(JSON.parse(fetchFn.mock.calls[1][1].body).quotation.address_to.country_code).toBe('CO');
    expect(fetchFn.mock.calls[2][1].headers.Authorization).toBe('Bearer tok');
    expect(String(fetchFn.mock.calls[2][0])).toMatch(/\/api\/v1\/quotations\/q1$/);
  }, 10_000);

  it('retries once with a fresh token after a 401', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValueOnce(json({ access_token: 'old' }))
      .mockReturnValueOnce(json({ error: 'expired' }, 401))
      .mockReturnValueOnce(json({ access_token: 'new' }))
      .mockReturnValueOnce(
        json({ data: { id: 'sh1', attributes: { workflow_status: 'success' } } }),
      );
    const client = new SkydropxClient(config, fetchFn as unknown as SkydropxFetch);
    const s = await client.getShipment('sh1');
    expect(s.id).toBe('sh1');
    expect(fetchFn.mock.calls[3][1].headers.Authorization).toBe('Bearer new');
  }, 10_000);
});

describe('skydropxErrorDetail', () => {
  it('aplana errores por campo para el log', () => {
    expect(
      skydropxErrorDetail({
        errors: { address_to: { area_level1: ['no es válido'] }, parcel: ['peso requerido'] },
      }),
    ).toBe('address_to: area_level1: no es válido; parcel: peso requerido');
    expect(skydropxErrorDetail({ message: 'Invalid', errors: ['a', 'b'] })).toBe('Invalid | a; b');
    expect(skydropxErrorDetail(null)).toBe('');
  });
});
