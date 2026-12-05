import { z } from 'zod';
import { OrganizationType } from '@adoptafacil/contracts';
import { isAllowedMapUrl, MAP_URL_MESSAGE } from './map-url';

/** Runtime validation for the M01 organization-profile update. `.strict()`
 *  rejects unknown keys, so formalization/verification fields can never be set
 *  through this endpoint (they are driven by the M01 state machine, T-102). */

const shortText = (max: number) => z.string().trim().max(max);
/**
 * Público por naturaleza (logo, portadas, redes, mapa): SOLO http(s). `z.url()`
 * por sí solo acepta `javascript:`/`data:` (cualquier cosa que `new URL()`
 * parsee), y estos valores terminan como `href`/`src` en el portal público.
 */
const url = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value), 'El enlace debe empezar por http:// o https://');
/** lowercase slug: letters/digits separated by single hyphens. */
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(63)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    // Mismo texto que `validateOptionalSlug` en el frontend (apps/web/src/
    // features/org/validation.ts) — con el fix de apiErrorFromResponse este
    // mensaje SÍ puede llegar a la UI, así que debe ser el mismo copy claro,
    // no jerga de desarrollador.
    'Solo se permiten letras minúsculas, números y guiones — sin espacios ni tildes.',
  );

/**
 * Run-7 R7-06: subdomain labels no organization may take. Each one would put
 * the organization's content under the platform's own certificate, where a
 * visitor expects AdoptaFácil itself (support, security, payments, sign-in).
 */
export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'api',
  'admin',
  'staging',
  'dev',
  'test',
  'demo',
  'beta',
  'soporte',
  'support',
  'ayuda',
  'help',
  'seguridad',
  'security',
  'pagos',
  'pago',
  'payments',
  'pay',
  'cobros',
  'facturacion',
  'billing',
  'cuenta',
  'cuentas',
  'account',
  'accounts',
  'login',
  'ingresar',
  'entrar',
  'registro',
  'signup',
  'auth',
  'sso',
  'oauth',
  'mail',
  'email',
  'correo',
  'smtp',
  'imap',
  'pop',
  'webmail',
  'status',
  'estado',
  'blog',
  'docs',
  'legal',
  'privacidad',
  'privacy',
  'plataforma',
  'platform',
  'equipo',
  'adoptafacil',
  'adopta-facil',
  'oficial',
  'verificacion',
  'verify',
  'cdn',
  'static',
  'assets',
  'media',
  'files',
  'archivos',
  'mercadopago',
  'donaciones',
  'donar',
  'ns1',
  'ns2',
  'mx',
  'ftp',
  'vpn',
]);

const subdomain = slug.refine(
  (value) => !RESERVED_SUBDOMAINS.has(value),
  'Ese subdominio está reservado por AdoptaFácil. Elige otro.',
);

export const updateOrgProfileSchema = z
  .object({
    name: shortText(200).min(1).optional(),
    nit: shortText(50).optional(),
    legalName: shortText(200).optional(),
    description: shortText(5000).optional(),
    logoUrl: url.optional(),
    coverPhotos: z.array(url).max(20).optional(),
    whatsapp: shortText(30).optional(),
    contactEmail: z.string().trim().toLowerCase().email().max(320).optional(),
    phone: shortText(30).optional(),
    location: z
      .object({
        country: shortText(100).optional(),
        department: shortText(100).optional(),
        city: shortText(100).optional(),
        address: shortText(300).optional(),
      })
      .strict()
      .optional(),
    socialLinks: z
      .object({
        instagram: url.optional(),
        facebook: url.optional(),
        tiktok: url.optional(),
        website: url.optional(),
      })
      .strict()
      .optional(),
    // S2-PORTAL: contenido de las tabs públicas "Nosotros"/"Información".
    aboutUs: shortText(2000).optional(),
    extendedContact: z
      .object({
        hours: shortText(200).optional(),
        fullAddress: shortText(300).optional(),
        mapUrl: url.refine(isAllowedMapUrl, MAP_URL_MESSAGE).optional(),
        additionalPhones: z.array(shortText(30)).max(10).optional(),
      })
      .strict()
      .optional(),
    subdomain: subdomain.optional(),
    slug: slug.optional(),
    organizationType: z.nativeEnum(OrganizationType).optional(),
  })
  .strict();

export const uploadTargetSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(150).optional(),
  })
  .strict();
