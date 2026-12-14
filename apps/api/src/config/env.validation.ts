import { z } from 'zod';

/** A module feature flag: true only for the exact string "true" (fails closed). */
function featureFlag() {
  return z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((value) => value === true || value === 'true');
}

/**
 * Single source of truth for backend configuration.
 * The API refuses to boot if any required variable is missing or malformed —
 * this is the "validación de configuración al arranque" required by Sprint 0.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  // Comma-separated list of allowed CORS origins.
  API_CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().url(),
  // Non-superuser application role connection (RLS is enforced against it).
  // Must be part of the validated schema: @nestjs/config only assigns the
  // VALIDATED keys back to process.env, and PrismaService reads
  // process.env.DATABASE_URL_APP at construction — omitting it here would strip
  // it from process.env and break `pnpm --filter api dev`.
  DATABASE_URL_APP: z.string().url(),
  // Plan de escala (B4): pool de conexiones de Prisma, explícito. Sin valor,
  // Prisma usa 2 × CPU + 1 (5 en un VPS de 2 vCPU). Con PgBouncer delante, este
  // número es por réplica y PgBouncer reparte las conexiones reales.
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(200).optional(),
  // Segundos que una petición espera una conexión libre antes de fallar.
  DATABASE_POOL_TIMEOUT_S: z.coerce.number().int().min(1).max(120).default(10),
  // true cuando DATABASE_URL_APP apunta a PgBouncer en modo transacción
  // (Prisma desactiva las sentencias preparadas con nombre).
  DATABASE_PGBOUNCER: featureFlag(),
  // Tope por sentencia dentro de las transacciones con tenant (SET LOCAL): una
  // consulta desbocada no retiene una conexión del pool indefinidamente.
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(15_000),
  REDIS_URL: z.string().url(),
  // Plan de escala (B7): 'api' sirve HTTP sin workers de colas, 'worker' corre
  // los workers, 'all' hace ambas cosas (desarrollo local). Ver app-role.ts.
  APP_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
  // Plan de escala (B5/B10): Redis APARTE para la caché de lecturas públicas
  // (allkeys-lru). Vacío = sin caché en Redis (solo cabeceras para la CDN).
  REDIS_CACHE_URL: z.string().url().optional(),
  // Segundos que una lectura pública vive en Redis y en la CDN (s-maxage).
  PUBLIC_CACHE_TTL_S: z.coerce.number().int().min(1).max(3600).default(30),
  // Plan de escala (B6): presupuesto por minuto de lecturas públicas por IP y
  // de escrituras por organización. Con Cloudflare delante, TRUST_PROXY_HOPS
  // debe contar también el salto de Cloudflare para ver la IP real.
  PUBLIC_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(600),
  ORG_WRITE_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(300),
  // Plan de escala (B9): token del scrape de Prometheus (GET /metrics con
  // Authorization: Bearer). Sin valor, /metrics responde 404.
  METRICS_TOKEN: z.string().min(24).optional(),
  // Una línea JSON por petición (id, método, ruta plantilla, estado, ms).
  HTTP_ACCESS_LOG: featureFlag(),
  // Alertas de errores (auditoría go/no-go 2026-11-23, B1): URL que recibe un
  // POST de texto plano por cada error 500 nuevo o fallo de la conciliación de
  // pagos (ntfy, Slack, Discord…). La misma de deploy/.env para los scripts.
  // Vacía = solo log. Nunca se le envían datos personales.
  ALERT_WEBHOOK_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional(),
  ),
  // Conciliación automática con Mercado Pago (B3): cada cuánto se revisan las
  // organizaciones con donaciones pendientes (por defecto 15 min). La pasada
  // completa de todas las cuentas conectadas es diaria.
  PAYMENT_RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(900_000),
  // T-110 (auth/RF05): base URL of the web app, used to build the clickable
  // password-reset link emailed to users ({WEB_BASE_URL}/reset-password?token=…).
  // Defaults to the Vite dev server so local dev works without extra config; set
  // it to the real public origin in production.
  WEB_BASE_URL: z.string().url().default('http://localhost:5173'),
  // Decoración de temporada de los correos (Navidad del 20 nov al 7 ene, hora
  // Colombia). `auto` = por fecha; `off` = nunca; `navidad` = siempre (revisión).
  SEASONAL_THEME: z.enum(['auto', 'off', 'navidad']).default('auto'),
  // T-109 (notifications): which NotificationPort adapter to bind. `log` = stub
  // that only logs (default; tests/dev never send). `smtp` = real email via
  // SMTP. Swap happens in NotificationModule, no consumer changes. When `smtp`,
  // the SMTP_* vars below are REQUIRED (fail-fast, see the refine).
  NOTIFICATION_DRIVER: z.enum(['log', 'smtp']).default('log'),
  // Notificaciones push web (VAPID). Sin estas dos claves el push queda
  // apagado y el resto de avisos (bandeja y correo) sigue igual.
  VAPID_PUBLIC_KEY: z.string().min(20).max(200).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).max(200).optional(),
  VAPID_SUBJECT: z.string().min(7).max(200).default('mailto:soporte@adoptafacil.co'),
  // SMTP credentials — read ONLY from env; never hardcoded, never committed.
  // Optional at the schema level so `log` mode boots without them; the refine
  // enforces their presence when the driver is `smtp`.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  SMTP_FROM: z.string().min(1).optional(),
  // SMTP_USER/SMTP_PASS van juntas o no van: sin ellas la API habla sin
  // autenticarse, lo que solo sirve con un relay propio en la red interna de
  // Docker (Postfix en el mismo VPS). Un proveedor externo siempre las pide.
  // Firma DKIM hecha por la propia API (nodemailer, código abierto): las tres
  // van juntas o no van. Sirve cuando el servidor que entrega el correo no firma
  // por nosotros (Postfix propio). La clave es PEM; en una sola línea, con los
  // saltos escritos como \n. Ver docs/operacion/CORREO.md.
  SMTP_DKIM_DOMAIN: z.string().min(1).optional(),
  SMTP_DKIM_SELECTOR: z.string().min(1).optional(),
  SMTP_DKIM_PRIVATE_KEY: z.string().min(1).optional(),
  // Email delivery queue (BullMQ on the same Redis). Every email is a job: the
  // request only enqueues it and a worker renders + sends it, with retries.
  // Tune these to the SMTP provider's limits; no code change needed.
  //   CONCURRENCY: emails a worker sends in parallel (SMTP pool size too).
  //   RATE_MAX per RATE_DURATION_MS: ceiling across all workers.
  //   ATTEMPTS: tries per email (exponential backoff from 30 s) before it
  //   stays as failed in the queue.
  EMAIL_QUEUE_CONCURRENCY: z.coerce.number().int().positive().max(50).default(5),
  EMAIL_QUEUE_RATE_MAX: z.coerce.number().int().positive().default(10),
  EMAIL_QUEUE_RATE_DURATION_MS: z.coerce.number().int().positive().default(1_000),
  EMAIL_QUEUE_ATTEMPTS: z.coerce.number().int().positive().max(20).default(6),
  // T-106 (M03/RF09): interval of the repeatable clinical-reminders scan job.
  // Configurable for dev/test; defaults to daily. Kept in the validated schema so
  // it survives @nestjs/config (which only re-exposes validated keys).
  REMINDERS_SCAN_INTERVAL_MS: z.coerce.number().int().positive().default(86_400_000),
  // Look-ahead window (days) for the scan: events due within this many days
  // (or already overdue) generate a reminder.
  REMINDERS_WINDOW_DAYS: z.coerce.number().int().min(0).max(365).default(30),
  // S2-08 (M13 organization summary): a document counts toward
  // `documentsExpiringSoon` when it expires within this many days from now.
  // TODO(client): 30 is an initial default (no business decision fixes this
  // threshold yet) — redefine via env, no code change needed.
  DOCUMENTS_EXPIRING_SOON_WINDOW_DAYS: z.coerce.number().int().min(0).max(365).default(30),
  // T-108 (storage): which StoragePort adapter to bind. `disk` = real filesystem
  // (prod on the VPS); `stub` = in-memory (tests set this via load-env). Default
  // `disk` so production persists real bytes unless explicitly overridden.
  STORAGE_DRIVER: z.enum(['stub', 'disk', 's3']).default('disk'),
  // STORAGE_DRIVER=s3: any S3-compatible bucket (Cloudflare R2, Backblaze B2,
  // AWS S3). Path-style URLs: `${S3_ENDPOINT}/${S3_BUCKET}/<key>`. The bucket
  // stays private; bytes are still served through the API's storage endpoints.
  S3_ENDPOINT: z.string().url().optional(),
  // R2 uses `auto`.
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  // Root directory for the disk adapter (outside the webroot; per-tenant subdirs).
  STORAGE_DISK_ROOT: z.string().min(1).default('./.storage'),
  // Max upload size in MB (enforced by the adapter and the upload endpoint).
  STORAGE_MAX_FILE_MB: z.coerce.number().int().positive().max(100).default(15),
  // Videos de la comunidad: ffmpeg/ffprobe (en el PATH de la imagen de la API).
  FFMPEG_PATH: z.string().min(1).default('ffmpeg'),
  FFPROBE_PATH: z.string().min(1).default('ffprobe'),
  // Video de seguimiento postadopción (máximo 30 s, decisión del 2026-10-17):
  // peso máximo en MB. TODO(client): confirmar los 50 MB propuestos.
  FOLLOWUP_VIDEO_MAX_MB: z.coerce.number().int().positive().max(100).default(50),
  // Base URL the API is reachable at, used to build upload/serve URLs.
  STORAGE_PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),
  // Plan de escala (B2): host de la CDN para los archivos PÚBLICOS (fotos,
  // logos). Es la misma API detrás de Cloudflare con un nombre propio (p. ej.
  // https://img.adoptafacil.org/api): la CDN guarda la respuesta de
  // /storage/public (Cache-Control largo) y la API solo atiende los fallos de
  // caché. Los archivos privados nunca usan este host. Vacío = sin CDN.
  STORAGE_PUBLIC_CDN_BASE_URL: z.string().url().optional(),
  // T-052 (payments): which PaymentPort adapter to bind. 'fake' = deterministic
  // dev/test double (default). Swap happens in PaymentModule, no consumer
  // changes. 'disabled' (Ola 1, R0-1): binds an adapter that refuses every
  // call — the production value while money stays off (D1–D7). 'fake' is
  // rejected in production by assertProductionSafety below.
  // 'mercadopago' (ADR-PAG-003, 2026-11-06, decisión del dueño): each
  // organization connects ITS OWN Mercado Pago account through OAuth
  // (`organization_mercadopago_connections`, tokens encrypted) and every
  // donation is a Checkout Pro preference created with ITS access token.
  // No split, no platform fee, no custody.
  PAYMENT_DRIVER: z.enum(['fake', 'mercadopago', 'disabled']).default('fake'),
  // Public origin of THIS API (OAuth redirect and notification URLs). Optional:
  // falls back to STORAGE_PUBLIC_BASE_URL.
  API_PUBLIC_BASE_URL: z.string().url().optional(),
  // SOLO para el arranque de punta a punta del CI (compose de producción en
  // https://localhost con la CA interna de Caddy). Fuera de eso, en producción
  // ninguna URL pública puede apuntar a localhost: los enlaces a archivos y los
  // correos llevarían a una dirección que solo existe en el servidor.
  ALLOW_LOOPBACK_PUBLIC_URLS: featureFlag(),
  // Mercado Pago (ADR-PAG-003). Credentials of AdoptaFácil's application in
  // "Tus integraciones" (developers panel). Optional at the schema level so
  // the other drivers boot without them; required when
  // PAYMENT_DRIVER=mercadopago (REQUIRED_MERCADOPAGO_KEYS). Never logged.
  MERCADOPAGO_BASE_URL: z.string().url().default('https://api.mercadopago.com'),
  MERCADOPAGO_AUTHORIZE_URL: z.string().url().optional(),
  MERCADOPAGO_CLIENT_ID: z.string().min(1).optional(),
  MERCADOPAGO_CLIENT_SECRET: z.string().min(1).optional(),
  // Secret signature of the application's webhooks ("Tus integraciones" →
  // Webhooks → Clave secreta). Verifies `x-signature` on every notification.
  MERCADOPAGO_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Webhook secret of the Checkout Pro (Orders) application; falls back to the shared one. */
  MERCADOPAGO_ORDERS_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Exact redirect URI registered in the application. Optional: falls back to
  // `${API_PUBLIC_BASE_URL}/org/mercadopago/callback`.
  MERCADOPAGO_OAUTH_REDIRECT_URI: z.string().url().optional(),
  // PKCE (S256) on the OAuth flow. Turn on ONLY after enabling PKCE in the
  // application's settings in Mercado Pago (otherwise the exchange fails).
  MERCADOPAGO_OAUTH_PKCE: featureFlag(),
  // Sandbox: ask for test tokens (subscriptions still open `sandbox_init_point`). OFF unless "true".
  MERCADOPAGO_TEST: featureFlag(),
  // Whether the OAuth code exchange sends `test_token=true`. Unset: follows
  // MERCADOPAGO_TEST (unchanged behavior). Set it to "false" to keep sandbox
  // (test users only) but NOT send `test_token`: Mercado Pago support says the
  // parameter belongs to the Checkout API Marketplace test flow, not Checkout Pro.
  MERCADOPAGO_OAUTH_TEST_TOKEN: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((value) =>
      value === undefined || value === '' ? undefined : value === true || value === 'true',
    ),
  // Sandbox only: email of the Mercado Pago TEST BUYER. A plan subscription is
  // created for this email instead of the logged-in user's, because in the
  // sandbox the payer email must be the test buyer's. Ignored unless
  // MERCADOPAGO_TEST=true and refused in production.
  MERCADOPAGO_TEST_PAYER_EMAIL: z.string().email().optional(),
  // Access token of AdoptaFácil's OWN Mercado Pago account. ONLY for charging
  // AdoptaFácil's plans (subscriptions); never used for a donation.
  MERCADOPAGO_PLATFORM_ACCESS_TOKEN: z.string().min(1).optional(),
  // Café de AdoptaFácil: dominios que el equipo puede imprimir en el QR de una
  // presentación (separados por coma). El dominio queda fijo al crearla.
  COFFEE_QR_DOMAINS: z.string().default('adoptafacil.org'),
  // Envíos del café con Skydropx PRO (docs/envios/skydropx.md). Sin
  // CLIENT_ID/SECRET el café sigue cobrando el envío fijo del lote. Credenciales
  // en Skydropx → Conexiones → API. Nunca se registran en logs.
  // Cuenta de Colombia: https://pro.skydropx.com.co (sandbox: https://sb-pro.skydropx.com.co).
  SKYDROPX_BASE_URL: z.string().url().default('https://pro.skydropx.com.co'),
  SKYDROPX_CLIENT_ID: z.string().min(1).optional(),
  SKYDROPX_CLIENT_SECRET: z.string().min(1).optional(),
  // Secreto del webhook de Skydropx: el valor del encabezado `Authorization:
  // Bearer <token>` del formulario de webhooks (o el final de la URL
  // `/coffee/webhooks/skydropx/<token>`). Sin él, el webhook responde 404.
  SKYDROPX_WEBHOOK_TOKEN: z.string().min(24).optional(),
  // Comprar la guía sola apenas se confirma el pago. "false" = el equipo la
  // genera con un botón en el panel.
  SKYDROPX_AUTO_LABEL: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((value) => !(value === false || value === 'false')),
  // Página de rastreo con la marca de AdoptaFácil (Skydropx → Página de
  // rastreo → Compartir URL). `{tracking}` se reemplaza por el número de guía.
  SKYDROPX_TRACKING_URL: z.string().url().optional(),
  // Origen de los envíos (bodega del café).
  SKYDROPX_ORIGIN_NAME: z.string().min(1).default('AdoptaFácil'),
  SKYDROPX_ORIGIN_COMPANY: z.string().min(1).default('AdoptaFácil'),
  SKYDROPX_ORIGIN_PHONE: z.string().min(7).optional(),
  SKYDROPX_ORIGIN_EMAIL: z.string().email().optional(),
  SKYDROPX_ORIGIN_STREET: z.string().min(3).optional(),
  SKYDROPX_ORIGIN_NEIGHBORHOOD: z.string().min(1).optional(),
  SKYDROPX_ORIGIN_CITY: z.string().min(2).optional(),
  SKYDROPX_ORIGIN_DEPARTMENT: z.string().min(2).optional(),
  SKYDROPX_ORIGIN_POSTAL_CODE: z
    .string()
    .regex(/^[0-9]{6}$/)
    .optional(),
  // Caja del café: medidas (cm, "largoxanchoxalto" para hasta 2 bolsas; crece
  // en alto con más bolsas) y peso extra del empaque (g).
  SKYDROPX_PARCEL_CM: z
    .string()
    .regex(/^\d{1,3}x\d{1,3}x\d{1,3}$/)
    .default('25x18x10'),
  SKYDROPX_PACKAGING_GRAMS: z.coerce.number().int().min(0).max(5000).default(150),
  // Optional statement descriptor shown on the donor's card statement.
  MERCADOPAGO_STATEMENT_DESCRIPTOR: z.string().min(1).max(22).optional(),
  // Token renewal: scan interval (default daily) and how many days before
  // expiry a token is renewed (tokens last ~180 days).
  MERCADOPAGO_TOKEN_REFRESH_SCAN_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(86_400_000),
  MERCADOPAGO_TOKEN_REFRESH_WINDOW_DAYS: z.coerce.number().int().positive().max(170).default(30),
  // S-5-REDISEÑO (M07/RF17, T-057): interval of the repeatable sponsorship
  // billing scan job — opens a new period for sponsorships that just reached
  // their nextBillingAt, and advances the reminder/retry ladder of open
  // periods. Defaults to daily, same cadence as REMINDERS_SCAN_INTERVAL_MS.
  SPONSORSHIP_BILLING_SCAN_INTERVAL_MS: z.coerce.number().int().positive().default(86_400_000),
  // Interval of the payment-status POLLER (checks
  // PaymentPort.getCollectionStatus for every pending attempt). Confirmation
  // is via polling, not the gateway webhook — that webhook is hardcoded for
  // concept_kind='campaign' inside donations/** (Fabián's domain); extending
  // it for 'sponsorship' was out of scope here (confirmed with the user,
  // 2026-08-24). A shorter interval than the daily scan keeps confirmation
  // close to real time without needing that cross-domain change.
  SPONSORSHIP_PAYMENT_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(300_000),
  // Tolerant reminder/retry ladder day-offsets (S-5-REDISEÑO Objetivo 3),
  // ALL measured from a billing period's OWN periodStartedAt — never a fixed
  // calendar date. Product decision taken 2026-08-24 (equipo): several
  // reminders + up to 2 new payment links (3 attempts total) before
  // suspending. These are DEFAULTS, not a rule fixed by the base document —
  // adjustable via env with no code change.
  SPONSORSHIP_REMINDER_DAY_1: z.coerce.number().int().positive().default(5),
  SPONSORSHIP_EXPIRE_ATTEMPT_1_DAY: z.coerce.number().int().positive().default(10),
  SPONSORSHIP_REMINDER_DAY_2: z.coerce.number().int().positive().default(15),
  SPONSORSHIP_EXPIRE_ATTEMPT_2_DAY: z.coerce.number().int().positive().default(20),
  SPONSORSHIP_REMINDER_FINAL_DAY: z.coerce.number().int().positive().default(25),
  SPONSORSHIP_EXPIRE_ATTEMPT_3_DAY: z.coerce.number().int().positive().default(30),
  // T-Google-SignIn (auth): which IdentityPort adapter to bind. `fake` = a
  // deterministic dev/test double that accepts a documented fake token format
  // (default — no real Google account needed); `google` verifies real Google
  // ID tokens via google-auth-library. Swap happens in IdentityModule, no
  // consumer changes (same PAYMENT_DRIVER-style seam). When
  // AUTH_IDENTITY_DRIVER=google, GOOGLE_OAUTH_CLIENT_ID below is REQUIRED
  // (fail-fast, see the refine). The client has not handed over real Google
  // OAuth credentials yet, so `google` cannot be exercised end-to-end until
  // then — same "stub until credentials exist" shape PAYMENT_DRIVER had
  // before T-052.
  // 'disabled' (Ola 1, R0-1, SEC-001): `POST /auth/google` answers 404 —
  // the production value until real Google credentials exist. 'fake' is
  // rejected in production by assertProductionSafety below.
  AUTH_IDENTITY_DRIVER: z.enum(['fake', 'google', 'disabled']).default('fake'),
  // Google OAuth 2.0 Client ID (web application type) the ID token's audience
  // must match. Read ONLY from env; never hardcoded, never committed.
  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  // Ola 1 (R0-1): DianPort and SignaturePort only had a fake adapter, bound
  // unconditionally. Both are now selectable so production can bind the
  // 'disabled' adapter (refuses instead of pretending): the fake DIAN
  // auto-verified RTE (SEC-003) and the fake signature emitted "fake:" ids on
  // real contracts. 'fake' stays the dev/test default.
  DIAN_DRIVER: z.enum(['fake', 'disabled']).default('fake'),
  // 'internal' (decisión del dueño, 2026-11-24): firma electrónica simple de
  // la propia plataforma, el valor de producción para firmar contratos.
  SIGNATURE_DRIVER: z.enum(['fake', 'internal', 'disabled']).default('fake'),
  // Ola 1 (R1-1): module feature flags. OFF unless the value is exactly
  // "true", in every environment — a missing or misspelled flag fails closed.
  // A module that is off answers 404 in the API (FeatureFlagGuard) and is
  // hidden in the web (GET /public/config/features).
  FEATURE_PAYMENTS: featureFlag(),
  FEATURE_SPONSORSHIPS: featureFlag(),
  FEATURE_DONATION_CERTIFICATES: featureFlag(),
  // Donaciones únicas a rescatistas y hogares de paso NO formalizados
  // (decisión del dueño, 2026-12-12). Encendidas por defecto; `off` es el
  // interruptor de apagado si el abogado o un incidente lo piden: entonces
  // solo cobran las personas jurídicas, como antes.
  INFORMAL_DONATIONS: z.enum(['on', 'off']).default('on'),
  FEATURE_COMMUNITY: featureFlag(),
  // Muro de publicaciones de Comunidad, aparte del directorio de servicios.
  FEATURE_COMMUNITY_WALL: featureFlag(),
  // M13 · estampar firmas de representantes en los reportes. Apagado (falla
  // cerrado) hasta que cada firmante apruebe el documento con su propia cuenta:
  // sin eso, quien genera podría firmar por otros sin su consentimiento.
  REPORTS_SIGNATURES_ENABLED: featureFlag(),
  FEATURE_REPUTATION: featureFlag(),
  FEATURE_RESOURCES: featureFlag(),
  FEATURE_MARKETPLACE: featureFlag(),
  FEATURE_VOLUNTEERING_MINORS: featureFlag(),
  // Perdidos y encontrados (avisos públicos de animales). OFF by default.
  FEATURE_LOST_FOUND: featureFlag(),
  // Planes y suscripciones: OFF by default. While off every organization is
  // treated as plan `pro` (nothing gated, nothing charged); turning it on is
  // the owner's call once the subscription can actually be invoiced.
  PLAN_ENFORCEMENT: featureFlag(),
  // Fecha del lanzamiento comercial (ISO-8601, p. ej. 2026-11-01). Desde ahí y
  // durante LAUNCH_PRO_PROMO_MONTHS (1 mes, el "Black Friday" de lanzamiento) toda organización SIN suscripción
  // pagada tiene Pro gratis, plantillas de pago incluidas. Sin la fecha no hay
  // promoción: con PLAN_ENFORCEMENT encendido, quien no paga queda en Gratis.
  PLAN_LAUNCH_DATE: z
    .string()
    .optional()
    .refine((value) => value === undefined || !Number.isNaN(Date.parse(value)), {
      message: 'PLAN_LAUNCH_DATE debe ser una fecha ISO-8601 (por ejemplo 2026-11-01)',
    }),
  // Días de prueba Pro de cada organización nueva. Sin valor rige
  // NEW_ORG_TRIAL_DAYS (packages/contracts, 14 días); 0 apaga la prueba.
  PLAN_NEW_ORG_TRIAL_DAYS: z.coerce.number().int().min(0).max(365).optional(),
  // Dominio propio del portal (Pro). Sin CUSTOM_DOMAIN_CNAME_TARGET la función
  // está apagada (la organización ve "aún no disponible"). El destino es un
  // nombre de AdoptaFácil que resuelve al servidor SIN el proxy de Cloudflare
  // (p. ej. portales.adoptafacil.org, nube gris) y CUSTOM_DOMAIN_IPV4 la IP
  // pública del servidor, para quien conecta la raíz del dominio con un
  // registro A. Ver docs/operacion/DOMINIO-PROPIO.md.
  CUSTOM_DOMAIN_CNAME_TARGET: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, 'debe ser un nombre de host')
    .optional(),
  CUSTOM_DOMAIN_IPV4: z.ipv4().optional(),
  // Cloudflare for SaaS (docs/operacion/DOMINIO-PROPIO.md): con los dos, cada
  // dominio propio verificado se registra como custom hostname de la zona de
  // AdoptaFácil y entra por Cloudflare, con el origen cerrado a sus IPs. El
  // token solo necesita Zone → SSL and Certificates → Edit sobre esa zona.
  // Con SaaS no se conecta la raíz del dominio (CUSTOM_DOMAIN_IPV4 se ignora).
  CLOUDFLARE_SAAS_ZONE_ID: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{32}$/, 'debe ser el Zone ID de Cloudflare (32 caracteres hex)')
    .optional(),
  CLOUDFLARE_SAAS_API_TOKEN: z.string().trim().min(20).optional(),
  // Written approval reference (PSP confirmation + legal review, D1–D7/D17)
  // that production requires before FEATURE_PAYMENTS or FEATURE_SPONSORSHIPS
  // can be turned on. Free text (ticket, email date, document id); it is only
  // checked for presence — the decision itself lives outside the code.
  PAYMENTS_PRODUCTION_APPROVAL_REF: z.string().min(1).optional(),
  // Ola 1 (R1-3, SEC-010): number of reverse-proxy hops in front of the API
  // (Caddy on the VPS = 1, Render = 1). Express derives req.ip from
  // X-Forwarded-For only across these hops, so the rate limiter sees the real
  // client IP and a spoofed header cannot pick it. 0 = no proxy (local dev).
  // Production must declare it explicitly.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
  // Ola 1 (R1-3, SEC-010): where the auth rate-limit counters live. 'redis'
  // shares them across instances and restarts; 'memory' is per-process (the
  // integration suite uses it so each app instance starts with a clean
  // budget). Production must use 'redis'.
  THROTTLER_STORAGE: z.enum(['memory', 'redis']).default('redis'),
  // Plan SEO (P0): shared budget per client IP for every anonymous /public/*
  // route, per minute. High enough for many people behind one carrier NAT.
  PUBLIC_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(300),
  // Same budget for a search crawler proven by reverse + forward DNS, shared
  // by ALL of that operator's IPs (see core/bots/verified-bots.ts).
  PUBLIC_RATE_LIMIT_BOT_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(1200),
  // Platform staff security (F19): TOTP for every session that uses a platform
  // role. Fails closed — only the exact string "false" turns it off, and
  // production refuses that (assertProductionSafety). The rest of the staff
  // session policy lives in core/auth/mfa/platform-security.config.ts.
  PLATFORM_MFA_REQUIRED: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((value) => !(value === false || String(value).trim().toLowerCase() === 'false')),
});

/** Runtime config type (from the base object schema). */
export type Env = z.infer<typeof envSchema>;

/** SMTP vars required when NOTIFICATION_DRIVER=smtp (fail-fast at boot, T-109). */
const REQUIRED_SMTP_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_FROM'] as const;

/** Grupos de variables SMTP que van completos o no van. */
const SMTP_ALL_OR_NONE_GROUPS = [
  ['SMTP_USER', 'SMTP_PASS'],
  ['SMTP_DKIM_DOMAIN', 'SMTP_DKIM_SELECTOR', 'SMTP_DKIM_PRIVATE_KEY'],
] as const;

/** Real gateways allowed to back the money modules in production. */
const REAL_PAYMENT_DRIVERS: readonly Env['PAYMENT_DRIVER'][] = ['mercadopago'];

/** Mercado Pago vars required when PAYMENT_DRIVER=mercadopago (fail-fast at boot). */
const REQUIRED_MERCADOPAGO_KEYS = [
  'MERCADOPAGO_CLIENT_ID',
  'MERCADOPAGO_CLIENT_SECRET',
  'MERCADOPAGO_WEBHOOK_SECRET',
] as const;

/** Google OAuth vars required when AUTH_IDENTITY_DRIVER=google (fail-fast at boot). */
const REQUIRED_GOOGLE_IDENTITY_KEYS = ['GOOGLE_OAUTH_CLIENT_ID'] as const;
const REQUIRED_S3_KEYS = [
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
] as const;

/**
 * Production safety rules (Ola 1, R0-1 / R1-1 / R1-3). Closes the root cause
 * of SEC-001/SEC-002/SEC-003: simulable adapters were active by default and
 * nothing stopped them in production. With NODE_ENV=production the API now
 * refuses to boot when any port is bound to a fake/stub/log adapter, when a
 * money module is on without a written approval reference, or when the
 * rate limiter cannot see real client IPs. Every rule lists the variable, so
 * a misconfigured deploy fails loud before serving a single request.
 */
export const PRODUCTION_FORBIDDEN_DRIVERS = {
  AUTH_IDENTITY_DRIVER: ['fake'],
  PAYMENT_DRIVER: ['fake'],
  STORAGE_DRIVER: ['stub'],
  NOTIFICATION_DRIVER: ['log'],
  DIAN_DRIVER: ['fake'],
  SIGNATURE_DRIVER: ['fake'],
} as const satisfies Partial<Record<keyof Env, readonly string[]>>;

function assertProductionSafety(env: Env, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production') return;
  const fail = (path: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });

  for (const [key, forbidden] of Object.entries(PRODUCTION_FORBIDDEN_DRIVERS)) {
    const value = env[key as keyof typeof PRODUCTION_FORBIDDEN_DRIVERS];
    if ((forbidden as readonly string[]).includes(value)) {
      fail(key, `${key}=${value} is a simulated adapter and is not allowed in production`);
    }
  }

  if (env.FEATURE_PAYMENTS || env.FEATURE_SPONSORSHIPS) {
    if (!REAL_PAYMENT_DRIVERS.includes(env.PAYMENT_DRIVER)) {
      fail(
        'PAYMENT_DRIVER',
        'FEATURE_PAYMENTS/FEATURE_SPONSORSHIPS require PAYMENT_DRIVER=mercadopago in production',
      );
    }
    if (!env.PAYMENTS_PRODUCTION_APPROVAL_REF) {
      fail(
        'PAYMENTS_PRODUCTION_APPROVAL_REF',
        'money modules need the written PSP + legal approval reference in production',
      );
    }
  }
  // Sponsorships charge with the ORGANIZATION's own Mercado Pago grant since
  // #121 (SponsorshipCheckoutService → PaymentPort with mercadopagoCollector;
  // the adapter refuses any charge without it), so under ADR-PAG-003 they need
  // the same gateway and approval reference as donations and nothing more.
  // Their payment is confirmed by the single Mercado Pago notification URL,
  // which lives in the donations controller (`payments` flag): without it the
  // notification answers 404 and no month would ever settle.
  if (env.FEATURE_SPONSORSHIPS && !env.FEATURE_PAYMENTS) {
    fail(
      'FEATURE_SPONSORSHIPS',
      'sponsorships require FEATURE_PAYMENTS (their Mercado Pago notification is served by donations)',
    );
  }
  if (env.FEATURE_DONATION_CERTIFICATES && !env.FEATURE_PAYMENTS) {
    fail('FEATURE_DONATION_CERTIFICATES', 'donation certificates require FEATURE_PAYMENTS');
  }
  if (env.FEATURE_VOLUNTEERING_MINORS) {
    // Prompt maestro §3.5 / F23: minors stay out of production until age
    // control, legal guardian and traceable consent exist.
    fail('FEATURE_VOLUNTEERING_MINORS', 'volunteering with minors is not allowed in production');
  }
  if (env.TRUST_PROXY_HOPS === undefined) {
    fail(
      'TRUST_PROXY_HOPS',
      'declare how many reverse proxies sit in front of the API (0 if none)',
    );
  }
  if (env.THROTTLER_STORAGE !== 'redis') {
    fail('THROTTLER_STORAGE', 'production rate limiting must be shared in Redis');
  }
  if (!env.PLATFORM_MFA_REQUIRED) {
    fail('PLATFORM_MFA_REQUIRED', 'platform staff must use two-step verification in production');
  }
  // ADR-PAG-003: Mercado Pago sends the OAuth `code` to the redirect URI and
  // every payment notification to the API's public origin. Over plain http
  // (or the localhost default) the code could be intercepted and no
  // notification would ever settle a donation.
  // Los planes, el café y la guardería cobran con la cuenta PROPIA de
  // AdoptaFácil (MERCADOPAGO_PLATFORM_ACCESS_TOKEN) aunque las donaciones sigan
  // apagadas (PAYMENT_DRIVER=disabled). Sin la clave secreta de webhooks la
  // API rechaza cada notificación: Mercado Pago cobraría y el plan nunca se
  // activaría. Por eso el token exige la clave y las mismas URLs https.
  if (env.MERCADOPAGO_PLATFORM_ACCESS_TOKEN && !env.MERCADOPAGO_WEBHOOK_SECRET) {
    fail(
      'MERCADOPAGO_WEBHOOK_SECRET',
      'MERCADOPAGO_PLATFORM_ACCESS_TOKEN charges plans and the coffee: without the webhook secret no payment would ever be confirmed',
    );
  }
  if (env.PAYMENT_DRIVER === 'mercadopago' || env.MERCADOPAGO_PLATFORM_ACCESS_TOKEN) {
    const apiBase = env.API_PUBLIC_BASE_URL ?? env.STORAGE_PUBLIC_BASE_URL;
    if (!isHttpsUrl(apiBase)) {
      fail(
        'API_PUBLIC_BASE_URL',
        'Mercado Pago needs the public https origin of the API in production',
      );
    }
    if (env.MERCADOPAGO_OAUTH_REDIRECT_URI && !isHttpsUrl(env.MERCADOPAGO_OAUTH_REDIRECT_URI)) {
      fail('MERCADOPAGO_OAUTH_REDIRECT_URI', 'the OAuth redirect URI must be https in production');
    }
    // The client secret, the OAuth codes and every org token go to these
    // hosts: in production they are pinned to Mercado Pago's own (the
    // overrides exist only for tests), so a typo can never ship them elsewhere.
    if (env.MERCADOPAGO_TEST_PAYER_EMAIL) {
      fail(
        'MERCADOPAGO_TEST_PAYER_EMAIL',
        'sandbox-only override of the plan payer email: remove it in production',
      );
    }
    if (!isMercadoPagoApiBase(env.MERCADOPAGO_BASE_URL)) {
      fail('MERCADOPAGO_BASE_URL', 'must be https://api.mercadopago.com in production');
    }
    if (
      env.MERCADOPAGO_AUTHORIZE_URL !== undefined &&
      !isMercadoPagoAuthorizeUrl(env.MERCADOPAGO_AUTHORIZE_URL)
    ) {
      fail(
        'MERCADOPAGO_AUTHORIZE_URL',
        "must be Mercado Pago's own https://auth.mercadopago.com[.xx]/authorization in production",
      );
    }
  }
  // Every emailed link (invitations, password reset, receipts, contracts) is
  // built from WEB_BASE_URL: the forgotten dev default (http://localhost:5173)
  // would email links nobody can open, and plain http would expose the tokens.
  if (!isHttpsUrl(env.WEB_BASE_URL)) {
    fail(
      'WEB_BASE_URL',
      'WEB_BASE_URL must be the public https origin of the web app in production',
    );
  }
  // Every file link the API hands out (photos, logos, campaign evidences, the
  // "Ver soporte" of a rendición de cuentas) is built from
  // STORAGE_PUBLIC_BASE_URL (or the CDN host for public files). The dev
  // default http://localhost:3000 would send visitors to an address that only
  // exists on the server.
  if (!isHttpsUrl(env.STORAGE_PUBLIC_BASE_URL)) {
    fail(
      'STORAGE_PUBLIC_BASE_URL',
      'STORAGE_PUBLIC_BASE_URL must be the public https URL of the API in production (e.g. https://<dominio>/api)',
    );
  }
  for (const key of ['STORAGE_PUBLIC_CDN_BASE_URL', 'API_PUBLIC_BASE_URL'] as const) {
    const value = env[key];
    if (value !== undefined && !isHttpsUrl(value)) {
      fail(key, `${key} must be an https URL in production`);
    }
  }
  // No public URL may point to this machine. Only the CI end-to-end boot of
  // this same compose on https://localhost opts out, explicitly.
  if (!env.ALLOW_LOOPBACK_PUBLIC_URLS) {
    for (const key of PUBLIC_URL_KEYS) {
      const value = env[key];
      if (value !== undefined && isLoopbackUrl(value)) {
        fail(key, `${key} points to localhost; use the public domain in production`);
      }
    }
  }
}

/** Env keys whose value ends up in a link that someone outside the server opens. */
export const PUBLIC_URL_KEYS = [
  'WEB_BASE_URL',
  'STORAGE_PUBLIC_BASE_URL',
  'STORAGE_PUBLIC_CDN_BASE_URL',
  'API_PUBLIC_BASE_URL',
] as const;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1']);

/** `localhost`, `*.localhost`, 127.x.x.x, 0.0.0.0 or ::1. Pure. */
export function isLoopbackUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost') || /^127\./.test(host);
  } catch {
    return false;
  }
}

/** `https://api.mercadopago.com` (trailing slash tolerated). Pure. */
export function isMercadoPagoApiBase(value: string | undefined): boolean {
  return value !== undefined && value.replace(/\/+$/, '') === 'https://api.mercadopago.com';
}

/** Mercado Pago's own OAuth authorize page (any country site). Pure. */
export function isMercadoPagoAuthorizeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      /^auth\.mercadopago\.com(\.[a-z]{2})?$/.test(url.hostname) &&
      url.port === '' &&
      url.pathname === '/authorization'
    );
  } catch {
    return false;
  }
}

/** `https://` origin (the dev default and any plain http are refused). */
export function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/** The validated schema + cross-field rules (fail-fast for smtp credentials). */
export const validatedEnvSchema = envSchema.superRefine((env, ctx) => {
  if (Boolean(env.CLOUDFLARE_SAAS_ZONE_ID) !== Boolean(env.CLOUDFLARE_SAAS_API_TOKEN)) {
    const missing = env.CLOUDFLARE_SAAS_ZONE_ID
      ? 'CLOUDFLARE_SAAS_API_TOKEN'
      : 'CLOUDFLARE_SAAS_ZONE_ID';
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [missing],
      message: 'CLOUDFLARE_SAAS_ZONE_ID y CLOUDFLARE_SAAS_API_TOKEN van juntos',
    });
  }
  if (env.NOTIFICATION_DRIVER === 'smtp') {
    for (const key of REQUIRED_SMTP_KEYS) {
      if (env[key] === undefined || env[key] === null || env[key] === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when NOTIFICATION_DRIVER=smtp`,
        });
      }
    }
    for (const group of SMTP_ALL_OR_NONE_GROUPS) {
      const present = group.filter((key) => env[key] !== undefined && env[key] !== '');
      if (present.length > 0 && present.length < group.length) {
        for (const key of group.filter((k) => !present.includes(k))) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required together with ${present.join(', ')}`,
          });
        }
      }
    }
  }
  if (env.PAYMENT_DRIVER === 'mercadopago') {
    for (const key of REQUIRED_MERCADOPAGO_KEYS) {
      if (env[key] === undefined || env[key] === null || env[key] === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when PAYMENT_DRIVER=mercadopago`,
        });
      }
    }
  }
  if (env.AUTH_IDENTITY_DRIVER === 'google') {
    for (const key of REQUIRED_GOOGLE_IDENTITY_KEYS) {
      if (env[key] === undefined || env[key] === null || env[key] === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when AUTH_IDENTITY_DRIVER=google`,
        });
      }
    }
  }
  if (env.STORAGE_DRIVER === 's3') {
    for (const key of REQUIRED_S3_KEYS) {
      if (env[key] === undefined || env[key] === null || env[key] === '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when STORAGE_DRIVER=s3`,
        });
      }
    }
  }
  assertProductionSafety(env, ctx);
});

/**
 * Variables que son interruptores (`featureFlag()`): se reconocen porque sin
 * valor dan `false` y con "true" dan `true`. Se calcula del esquema para que
 * un interruptor nuevo quede cubierto sin tocar esta lista.
 */
export const FEATURE_FLAG_KEYS: readonly string[] = Object.entries(envSchema.shape)
  .filter(([, schema]) => {
    const unset = (schema as z.ZodTypeAny).safeParse(undefined);
    const on = (schema as z.ZodTypeAny).safeParse('true');
    return unset.success && unset.data === false && on.success && on.data === true;
  })
  .map(([key]) => key);

/**
 * En producción un interruptor solo acepta "true" o "false". Antes,
 * `PLAN_ENFORCEMENT=on` (o `1`, `yes`, `True`) se leía en silencio como
 * apagado: se salía a producción creyendo que algo estaba encendido.
 */
function strictFlagIssues(config: Record<string, unknown>): string[] {
  if (config['NODE_ENV'] !== 'production') return [];
  return FEATURE_FLAG_KEYS.flatMap((key) => {
    const value = config[key];
    if (value === undefined || typeof value === 'boolean') return [];
    return value === 'true' || value === 'false'
      ? []
      : [`  - ${key}: "${String(value)}" is not valid; use true or false`];
  });
}

/**
 * Empty values count as "not set" (BLD-001): `pnpm setup:env` and PaaS
 * dashboards write `KEY=` for optional credentials, and `z.string().min(1)
 * .optional()` would otherwise reject the generated .env and stop the API.
 */
function dropEmptyValues(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config).filter(
      ([, value]) => !(typeof value === 'string' && value.trim() === ''),
    ),
  );
}

/**
 * @nestjs/config `validate` hook. Throws a readable error listing every
 * offending variable so a misconfigured environment fails fast and loud.
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const cleaned = dropEmptyValues(config);
  const parsed = validatedEnvSchema.safeParse(cleaned);
  const flagIssues = strictFlagIssues(cleaned);
  if (!parsed.success || flagIssues.length > 0) {
    const issues = [
      ...flagIssues,
      ...(parsed.success
        ? []
        : parsed.error.issues.map(
            (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
          )),
    ].join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

/** Connection options BullMQ/ioredis take, derived from the whole REDIS_URL. */
export interface RedisConnectionOptions {
  host: string;
  port: number;
  db: number;
  username?: string;
  password?: string;
  tls?: Record<string, never>;
}

/**
 * Parse REDIS_URL into the options BullMQ and ioredis expect (R1-7, BLD-003).
 * Keeps the database index, credentials and TLS (`rediss://`): before, only
 * host and port survived, so a password-protected Redis never authenticated
 * and two environments on different `/db` indexes consumed each other's jobs.
 */
export function parseRedisUrl(redisUrl: string): RedisConnectionOptions {
  const url = new URL(redisUrl);
  const dbPath = url.pathname.replace(/^\//, '');
  const db = dbPath === '' ? 0 : Number(dbPath);
  if (!Number.isInteger(db) || db < 0) {
    throw new Error(`REDIS_URL has an invalid database index "${dbPath}"`);
  }
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    db,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
