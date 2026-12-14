import type { Organization, OrganizationDashboardSummary } from '@adoptafacil/contracts';

export interface FirstStep {
  key: 'profile' | 'documents' | 'animal' | 'responsible_id' | 'payments';
  title: string;
  description: string;
  href: string;
  linkLabel: string;
  done: boolean;
}

export interface FirstStepsInput {
  summary: OrganizationDashboardSummary;
  /** `GET /org/profile` (solo los campos que importan aquí). */
  profile: Pick<Organization, 'logoUrl' | 'description' | 'aboutUs'> | null;
  /** Estado de los cobros en línea; `null` si no aplica (módulo apagado o sin permiso). */
  payments: 'connected' | 'pending' | null;
  /** A dónde se conectan los cobros. */
  paymentsHref: string;
  /**
   * Organización sin formalizar (2026-12-12): sus donaciones se activan con la
   * cédula de la persona responsable aprobada. `needed` = aún no está
   * aprobada; `approved` = ya; `null` = no aplica (persona jurídica o sin dato).
   */
  responsibleId?: 'needed' | 'approved' | null;
  /** A dónde se sube la cédula. */
  responsibleIdHref?: string;
}

/**
 * "Primeros pasos" de un refugio recién registrado. Cada paso se marca hecho
 * SOLO con un dato real que ya existe (nada de casillas que la persona marca a
 * mano): perfil con logo y descripción, al menos un animal publicado,
 * formalización por encima de "Informal" y, si hay pago en línea, cobros
 * conectados. Desde 2026-12-14 el portal es público sin esperar aprobación, así
 * que el animal va antes que los documentos: los documentos solo hacen falta
 * para recibir dinero.
 */
export function deriveFirstSteps(input: FirstStepsInput): FirstStep[] {
  const { summary, profile, payments, paymentsHref } = input;
  const hasText = (value?: string) => typeof value === 'string' && value.trim().length > 0;
  const steps: FirstStep[] = [
    {
      key: 'profile',
      title: 'Completa el perfil de tu refugio',
      description: 'Logo y descripción: es lo primero que ve quien quiere adoptar o donar.',
      href: '/organizacion',
      linkLabel: 'Completar perfil',
      done:
        !!profile &&
        hasText(profile.logoUrl) &&
        (hasText(profile.description) || hasText(profile.aboutUs)),
    },
    {
      key: 'animal',
      title: 'Publica tu primer animal',
      description: 'Con foto y su historia aparece en tu portal y en el catálogo de adopción.',
      href: '/animales',
      linkLabel: 'Publicar animal',
      done: summary.animalsActive > 0,
    },
    {
      key: 'documents',
      title: 'Sube tus documentos',
      description:
        'Solo hacen falta para recibir donaciones y para el sello de confianza. Puedes empezar sin RUT: te guiamos paso a paso.',
      href: '/organizacion/documentos',
      linkLabel: 'Ir a documentos',
      done: summary.formalizationPercent > 0,
    },
  ];
  if (payments && input.responsibleId) {
    steps.push({
      key: 'responsible_id',
      title: 'Sube la cédula de la persona responsable',
      description:
        'Tu organización aún no está formalizada: con esta cédula aprobada se activan tus donaciones en línea.',
      href: input.responsibleIdHref ?? '/organizacion/documentos',
      linkLabel: 'Subir cédula',
      done: input.responsibleId === 'approved',
    });
  }
  if (payments) {
    steps.push({
      key: 'payments',
      title: 'Conecta cómo recibir donaciones',
      description: input.responsibleId
        ? 'El dinero llega directo a la cuenta de Mercado Pago de la persona responsable.'
        : 'El dinero llega directo a la cuenta de tu organización.',
      href: paymentsHref,
      linkLabel: 'Conectar cobros',
      done: payments === 'connected',
    });
  }
  return steps;
}
