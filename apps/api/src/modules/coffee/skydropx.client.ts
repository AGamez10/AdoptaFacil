import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CoffeeShipmentEvent, CoffeeShipmentStatus } from '@adoptafacil/contracts';
import type { Env } from '../../config/env.validation';

export type SkydropxFetch = typeof fetch;

/** Dirección en el formato de Skydropx PRO (`area_level1` = departamento,
 *  `area_level2` = ciudad o municipio, `area_level3` = barrio). */
export interface SkydropxAddress {
  country_code: 'CO';
  area_level1: string;
  area_level2: string;
  area_level3: string;
  postal_code?: string;
  street1?: string;
  reference?: string;
  name?: string;
  company?: string;
  phone?: string;
  email?: string;
}

/** Medidas en cm y peso en kg. */
export interface SkydropxParcel {
  length: number;
  width: number;
  height: number;
  weight: number;
}

export interface SkydropxRate {
  id: string;
  carrier: string;
  service: string;
  days: number | null;
  /** Total en COP, redondeado hacia arriba a pesos enteros. */
  totalCop: number;
}

export interface SkydropxQuotation {
  id: string;
  rates: SkydropxRate[];
}

export interface SkydropxShipment {
  id: string;
  /** `in_progress` mientras la paquetería genera la guía; `success` o `failed`. */
  workflowStatus: string | null;
  trackingNumber: string | null;
  carrier: string | null;
  labelUrl: string | null;
  status: CoffeeShipmentStatus | null;
}

export interface SkydropxTracking {
  status: CoffeeShipmentStatus | null;
  events: CoffeeShipmentEvent[];
}

export class SkydropxError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : null;

/** Lee `obj.attributes.key` (JSON:API) o `obj.key`. */
function field(obj: unknown, key: string): unknown {
  if (!isObj(obj)) return undefined;
  if (isObj(obj.attributes) && key in obj.attributes) return obj.attributes[key];
  return obj[key];
}

/**
 * Estado de Skydropx/paquetería → estado del pedido. Skydropx documenta
 * CREATED, PICKED_UP, IN_TRANSIT, LAST_MILE, DELIVERY_ATTEMPT, DELIVERED,
 * CANCELED, EXCEPTION y PENDING; las paqueterías a veces mandan texto libre,
 * por eso se compara por palabras.
 */
export function normalizeShipmentStatus(raw: unknown): CoffeeShipmentStatus | null {
  const s = str(raw)?.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!s) return null;
  if (/cancel/.test(s)) return 'cancelled';
  if (/deliver(y|ed)?_?attempt|intento|attempt/.test(s)) return 'delivery_attempt';
  if (/delivered|entregad/.test(s)) return 'delivered';
  if (/last_?mile|out_?for_?delivery|en reparto|reparto|ultima milla/.test(s)) return 'last_mile';
  if (/transit|transito|en camino|ruta/.test(s)) return 'in_transit';
  if (/picked|recolect|recogid|admitid/.test(s)) return 'picked_up';
  if (/exception|incidencia|devol|return|novedad|lost|perdid|damage/.test(s)) return 'exception';
  if (/created|pending|label|generad|creat/.test(s)) return 'label_created';
  return null;
}

/** COP enteros, hacia arriba (las tarifas pueden traer decimales). */
function copUp(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.ceil(n) : Number.NaN;
}

export function parseQuotation(body: unknown): SkydropxQuotation & { completed: boolean } {
  const root = isObj(body) && isObj(body.data) ? body.data : body;
  const id = str(field(root, 'id')) ?? str(isObj(root) ? root.id : null) ?? '';
  const completed = field(root, 'is_completed') !== false;
  const rawRates = field(root, 'rates');
  const rates: SkydropxRate[] = [];
  for (const r of Array.isArray(rawRates) ? rawRates : []) {
    const rateId = str(isObj(r) ? r.id : null) ?? str(field(r, 'id'));
    const status = str(field(r, 'status'));
    // Solo tarifas con precio: `price_found_internal` / `price_found_external`.
    if (!rateId || (status && !status.startsWith('price_found'))) continue;
    if (field(r, 'success') === false) continue;
    const totalCop = copUp(field(r, 'total') ?? field(r, 'amount'));
    if (!Number.isFinite(totalCop)) continue;
    const currency = str(field(r, 'currency_code'))?.toUpperCase();
    if (currency && currency !== 'COP') continue;
    const daysRaw = Number(field(r, 'days'));
    rates.push({
      id: rateId,
      carrier: str(field(r, 'provider_display_name')) ?? str(field(r, 'provider_name')) ?? '—',
      service: str(field(r, 'provider_service_name')) ?? 'Estándar',
      days: Number.isFinite(daysRaw) && daysRaw >= 0 ? Math.round(daysRaw) : null,
      totalCop,
    });
  }
  return { id, rates, completed };
}

function findLabelUrl(node: unknown): string | null {
  const url = str(field(node, 'label_url'));
  return url && url.startsWith('https://') ? url : null;
}

export function parseShipment(body: unknown): SkydropxShipment {
  const data = isObj(body) && isObj(body.data) ? body.data : body;
  const included = isObj(body) && Array.isArray(body.included) ? body.included : [];
  const packages = [
    ...included.filter(isObj),
    ...(Array.isArray(field(data, 'packages')) ? (field(data, 'packages') as unknown[]) : []),
  ];
  let trackingNumber =
    str(field(data, 'master_tracking_number')) ?? str(field(data, 'tracking_number'));
  let labelUrl = findLabelUrl(data);
  let status = normalizeShipmentStatus(field(data, 'tracking_status'));
  for (const p of packages) {
    trackingNumber ??= str(field(p, 'tracking_number'));
    labelUrl ??= findLabelUrl(p);
    status ??= normalizeShipmentStatus(field(p, 'tracking_status'));
  }
  return {
    id: str(isObj(data) ? data.id : null) ?? '',
    workflowStatus: str(field(data, 'workflow_status')),
    trackingNumber,
    carrier: str(field(data, 'carrier_name')),
    labelUrl,
    status,
  };
}

const DATE_KEYS = ['date', 'datetime', 'occurred_at', 'created_at', 'timestamp', 'time'];
const TEXT_KEYS = ['description', 'details', 'message', 'status_description', 'status'];

/** Busca la lista de movimientos donde la ponga la respuesta. */
function findEvents(node: unknown, depth = 0): unknown[] | null {
  if (depth > 5) return null;
  if (Array.isArray(node)) {
    if (
      node.length > 0 &&
      node.every(
        (e) =>
          isObj(e) &&
          DATE_KEYS.some((k) => str(field(e, k))) &&
          TEXT_KEYS.some((k) => str(field(e, k))),
      )
    ) {
      return node;
    }
    for (const n of node) {
      const found = findEvents(n, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObj(node)) return null;
  for (const value of Object.values(node)) {
    const found = findEvents(value, depth + 1);
    if (found) return found;
  }
  return null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function parseTracking(body: unknown): SkydropxTracking {
  const data = isObj(body) && isObj(body.data) ? body.data : body;
  const events: CoffeeShipmentEvent[] = [];
  for (const e of findEvents(body) ?? []) {
    const rawDate = DATE_KEYS.map((k) => str(field(e, k))).find(Boolean);
    const at = rawDate ? new Date(rawDate) : null;
    const description = TEXT_KEYS.map((k) => str(field(e, k))).find(Boolean);
    if (!at || Number.isNaN(at.getTime()) || !description) continue;
    const location =
      str(field(e, 'location')) ??
      ([str(field(e, 'city')), str(field(e, 'state'))].filter(Boolean).join(', ') || null);
    events.push({
      at: at.toISOString(),
      description: clip(description, 200),
      location: location ? clip(location, 120) : null,
    });
  }
  events.sort((a, b) => b.at.localeCompare(a.at));
  const status =
    normalizeShipmentStatus(field(data, 'tracking_status')) ??
    normalizeShipmentStatus(field(data, 'status')) ??
    normalizeShipmentStatus(events[0]?.description);
  return { status, events: events.slice(0, 30) };
}

/**
 * Cliente de la API de Skydropx PRO (OAuth2 client_credentials, token de ~2 h
 * en memoria, límite de 2 solicitudes por segundo). Solo transporte: nunca
 * registra el token ni datos del comprador.
 *
 * Fuentes: centro de ayuda de Skydropx ("Cómo conectar la API Skydropx",
 * "Nueva API Skydropx") y la referencia en pro.skydropx.com/es-MX/api-docs:
 * `POST /api/v1/oauth/token`, `POST /api/v1/quotations` + `GET
 * /api/v1/quotations/:id` hasta `is_completed`, `POST /api/v1/shipments` con
 * `rate_id`, `GET /api/v1/shipments/:id` y `GET /api/v1/shipments/tracking`.
 * Las tarifas valen 24 h.
 */
@Injectable()
export class SkydropxClient {
  private readonly logger = new Logger(SkydropxClient.name);
  private readonly baseUrl: string;
  private readonly clientId: string | undefined;
  private readonly clientSecret: string | undefined;
  private token: { value: string; expiresAt: number } | null = null;
  private lastCall = 0;
  /** Espera entre llamadas (ms). Se puede bajar en pruebas. */
  pollDelayMs = 1500;

  constructor(
    config: ConfigService<Env, true>,
    @Optional()
    private readonly fetchFn: SkydropxFetch = globalThis.fetch.bind(globalThis),
  ) {
    this.baseUrl = (
      (config.get('SKYDROPX_BASE_URL', { infer: true }) as string | undefined) ??
      'https://pro.skydropx.com.co'
    ).replace(/\/+$/, '');
    this.clientId = config.get('SKYDROPX_CLIENT_ID', { infer: true }) as string | undefined;
    this.clientSecret = config.get('SKYDROPX_CLIENT_SECRET', { infer: true }) as string | undefined;
  }

  isConfigured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  /** Respeta el límite de Skydropx (2 solicitudes por segundo). */
  private async pace(): Promise<void> {
    const wait = this.lastCall + 550 - Date.now();
    this.lastCall = Date.now() + Math.max(wait, 0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  private async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > Date.now()) return this.token.value;
    if (!this.clientId || !this.clientSecret) throw new SkydropxError('Skydropx off', 0);
    await this.pace();
    const res = await this.fetchFn(`${this.baseUrl}/api/v1/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as Json | null;
    const value = str(body?.access_token);
    if (!res.ok || !value) {
      throw new SkydropxError(`Skydropx rejected the credentials (${res.status})`, res.status);
    }
    const ttl = typeof body?.expires_in === 'number' ? body.expires_in : 7200;
    this.token = { value, expiresAt: Date.now() + Math.max(ttl - 120, 60) * 1000 };
    return value;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    json?: unknown,
    attempt = 0,
  ): Promise<unknown> {
    const token = await this.accessToken(attempt > 0);
    await this.pace();
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 && attempt === 0) return this.request(method, path, json, 1);
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1200));
      return this.request(method, path, json, 1);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      const detail = skydropxErrorDetail(body);
      this.logger.warn(
        `skydropx ${method} ${path.split('?')[0]} → ${res.status}${detail ? ` ${detail.slice(0, 300)}` : ''}`,
      );
      throw new SkydropxError(
        `Skydropx ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`,
        res.status,
      );
    }
    return body;
  }

  /** Cotiza y espera a que todas las paqueterías respondan (máx. ~12 s). */
  async quote(
    from: SkydropxAddress,
    to: SkydropxAddress,
    parcel: SkydropxParcel,
    declaredValueCop?: number,
  ): Promise<SkydropxQuotation> {
    // Colombia: las paqueterías aseguran el envío y Skydropx exige el valor
    // declarado (dentro del paquete y en la raíz); sin él responde 422.
    const declared =
      declaredValueCop && declaredValueCop > 0 ? Math.round(declaredValueCop) : undefined;
    let q = parseQuotation(
      await this.request('POST', '/api/v1/quotations', {
        quotation: {
          address_from: from,
          address_to: to,
          parcel: declared ? { ...parcel, declared_amount: declared } : parcel,
          ...(declared ? { declared_amount: declared } : {}),
        },
      }),
    );
    for (let i = 0; !q.completed && q.id && i < 8; i++) {
      await new Promise((r) => setTimeout(r, this.pollDelayMs));
      q = parseQuotation(
        await this.request('GET', `/api/v1/quotations/${encodeURIComponent(q.id)}`),
      );
    }
    return { id: q.id, rates: q.rates };
  }

  /**
   * Compra la guía con una tarifa cotizada y espera a que la paquetería la
   * genere (máx. ~30 s). Cuesta dinero del saldo de Skydropx.
   */
  async createShipment(input: {
    rateId: string;
    from: SkydropxAddress;
    to: SkydropxAddress;
    parcel: SkydropxParcel;
    declaredValueCop: number;
    contents: string;
  }): Promise<SkydropxShipment> {
    let shipment = parseShipment(
      await this.request('POST', '/api/v1/shipments', {
        shipment: {
          rate_id: input.rateId,
          printing_format: 'standard',
          address_from: input.from,
          address_to: input.to,
          packages: [
            {
              package_number: '1',
              package_protected: false,
              declared_value: input.declaredValueCop,
              content: input.contents,
              ...input.parcel,
            },
          ],
        },
      }),
    );
    for (let i = 0; shipment.workflowStatus === 'in_progress' && shipment.id && i < 10; i++) {
      await new Promise((r) => setTimeout(r, Math.min(this.pollDelayMs * (i + 1), 5000)));
      shipment = await this.getShipment(shipment.id);
    }
    return shipment;
  }

  async getShipment(id: string): Promise<SkydropxShipment> {
    return parseShipment(await this.request('GET', `/api/v1/shipments/${encodeURIComponent(id)}`));
  }

  async tracking(trackingNumber: string, carrier: string): Promise<SkydropxTracking> {
    const qs = new URLSearchParams({ tracking_number: trackingNumber, carrier_name: carrier });
    return parseTracking(await this.request('GET', `/api/v1/shipments/tracking?${qs.toString()}`));
  }
}

/**
 * El motivo de un rechazo de Skydropx en una línea (`message`, `error` o
 * `errors`, que puede venir como texto, lista u objeto campo → mensajes).
 * Solo nombres de campo y mensajes de validación: nunca datos del comprador
 * más allá de lo que Skydropx repita (ciudad o departamento).
 */
export function skydropxErrorDetail(body: unknown): string {
  const flat = (v: unknown, depth = 0): string => {
    if (v === null || v === undefined || depth > 3) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v))
      return v
        .map((x) => flat(x, depth + 1))
        .filter(Boolean)
        .join('; ');
    if (typeof v === 'object') {
      return Object.entries(v as Record<string, unknown>)
        .map(([k, x]) => {
          const inner = flat(x, depth + 1);
          return inner ? `${k}: ${inner}` : '';
        })
        .filter(Boolean)
        .join('; ');
    }
    return '';
  };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return flat(body);
  const b = body as Record<string, unknown>;
  return [flat(b.message), flat(b.error), flat(b.errors)].filter(Boolean).join(' | ');
}
