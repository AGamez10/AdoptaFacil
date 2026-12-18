import { Role } from '@adoptafacil/contracts';
import {
  ADOPTIONS_MANAGEMENT_ROLES,
  ANIMAL_VIEW_ROLES,
  ORG_MEMBER_ROLES,
  ORG_SIGNERS_ROLES,
} from '../../../shell/navigation/nav-items';

/**
 * Contenido del asistente de guía (Ola 3, R3-8; decisión D14). Es TEXTO FIJO:
 * no hay modelo de lenguaje, ni red, ni llaves en el cliente, y nunca se leen
 * los valores de los formularios. La única entrada es la ruta actual, la sesión
 * (tipo de cuenta y roles) y los módulos encendidos; con eso se elige qué
 * mostrar. Cambiar el texto es editar este archivo.
 */

/** Quién está mirando, a grandes rasgos. */
export type GuideAudience = 'visitor' | 'person' | 'org' | 'platform';

export interface GuideStep {
  text: string;
  /** Enlace opcional al lugar donde se hace el paso. */
  to?: string;
  linkLabel?: string;
}

export interface GuideFlow {
  id: string;
  title: string;
  summary: string;
  audiences: readonly GuideAudience[];
  /** Si se indica, además hay que tener alguno de estos roles. */
  roles?: readonly Role[];
  steps: readonly GuideStep[];
}

/** Un consejo: texto solo, o texto con enlace al lugar donde se hace. */
export type GuideTip = string | GuideStep;

/** Enlace "Dónde se gestiona"; se oculta si la cuenta no tiene el rol o el módulo está apagado. */
export interface GuideLink {
  to: string;
  label: string;
  roles?: readonly Role[];
}

export interface PageHelp {
  /** Se prueba contra `location.pathname`; gana la primera que coincide. */
  match: RegExp;
  /** Si se indica, la ayuda solo aplica a estas audiencias (si no, sigue buscando). */
  audiences?: readonly GuideAudience[];
  title: string;
  tips: readonly GuideTip[];
  /** Accesos a los lugares relacionados: "esto se gestiona en…". */
  related?: readonly GuideLink[];
}

/** Roles de `POST /animals` (WRITE_ROLES en animals.controller.ts). */
const ANIMAL_WRITE_ROLES = [Role.Owner, Role.Administrator, Role.Operator, Role.Veterinarian];
/** Roles de `/org/documents` (ORG_DOCUMENTS_ROLES en nav-items.ts). */
const ORG_DOCUMENT_ROLES = [Role.Owner, Role.Administrator];
const PLATFORM_ROLES = [Role.PlatformAdmin, Role.PlatformSuperAdmin];

/** Qué hace cada rol, en una línea: el asistente lo muestra para que la persona sepa desde dónde mira. */
export const ROLE_SUMMARY: Record<Role, string> = {
  [Role.Owner]: 'Propietario(a): acceso completo a la organización, su equipo y sus planes.',
  [Role.Administrator]: 'Administrador(a): gestionas la organización junto al propietario.',
  [Role.Operator]:
    'Operador(a): atiendes el trabajo diario, como animales, adopciones y donaciones.',
  [Role.Volunteer]: 'Voluntario(a): apoyas a la organización con las tareas que te asignan.',
  [Role.TemporaryCollaborator]: 'Colaborador(a) temporal: acceso limitado a lo que te asignaron.',
  [Role.Veterinarian]:
    'Veterinario(a): registras y consultas el expediente clínico de los animales.',
  [Role.ReadOnlyAuditor]: 'Auditor(a) de solo lectura: puedes consultar, no modificar.',
  [Role.PlatformAdmin]: 'Equipo de AdoptaFácil: revisas organizaciones y documentos.',
  [Role.PlatformSuperAdmin]: 'Equipo de AdoptaFácil: administración completa de la plataforma.',
};

export const GUIDE_FLOWS: readonly GuideFlow[] = [
  {
    id: 'adoptar',
    title: 'Quiero adoptar',
    summary: 'De conocer a un animal a firmar el contrato.',
    audiences: ['visitor', 'person'],
    steps: [
      {
        text: 'Mira los animales disponibles: filtra por especie o busca por nombre, raza o ciudad.',
        to: '/adoptar',
        linkLabel: 'Ver animales',
      },
      {
        text: 'Abre la ficha del que te interese: verás su historia, su salud y quién lo cuida.',
      },
      {
        text: 'Crea tu cuenta de persona (es gratis) para poder enviar la solicitud.',
        to: '/register',
        linkLabel: 'Crear cuenta',
      },
      {
        text: 'Envía la solicitud desde la ficha del animal. La organización la revisa y te contacta.',
      },
      {
        text: 'Si te aprueban, ambas partes firman el contrato de adopción en línea.',
      },
      {
        text: 'Sigue tus solicitudes en "Mis solicitudes" y responde los seguimientos después de la adopción.',
        to: '/mis-solicitudes',
        linkLabel: 'Mis solicitudes',
      },
    ],
  },
  {
    id: 'registrar-organizacion',
    title: 'Registrar mi organización',
    summary: 'Gratis. Puedes empezar aunque todavía no tengas papeles.',
    audiences: ['visitor'],
    steps: [
      {
        text: 'Elige "Organización" y llena el formulario con el nombre y tus datos de acceso.',
        to: '/register',
        linkLabel: 'Ir al registro',
      },
      {
        text: 'Completa el perfil: ciudad, descripción, logo y una foto de portada.',
      },
      {
        text: 'Sube tus documentos (RUT, cámara de comercio). Si no los tienes, la plataforma te explica cómo sacarlos.',
      },
      {
        text: 'El equipo de AdoptaFácil revisa los documentos. Cada uno aprobado aparece como sello en tu portal.',
      },
      { text: 'Publica tus animales y comparte el enlace de tu portal.' },
    ],
  },
  {
    id: 'publicar-animal',
    title: 'Publicar un animal',
    summary: 'Una ficha clara ayuda a que encuentre hogar más rápido.',
    audiences: ['org'],
    roles: ANIMAL_WRITE_ROLES,
    steps: [
      {
        text: 'Entra a "Animales" y pulsa "Registrar animal".',
        to: '/animales',
        linkLabel: 'Animales',
      },
      {
        text: 'Escribe nombre, especie, edad aproximada, tamaño y una historia corta y honesta.',
      },
      {
        text: 'Sube varias fotos con buena luz: la primera es la que se ve en el catálogo.',
      },
      {
        text: 'Registra vacunas y esterilización en el expediente clínico: dan confianza a quien adopta.',
      },
      {
        text: 'Los animales disponibles para adopción aparecen en tu portal y en el catálogo general.',
      },
    ],
  },
  {
    id: 'subir-documentos',
    title: 'Subir los documentos de la organización',
    summary: 'Qué subir, cómo conseguirlo y qué se desbloquea.',
    audiences: ['org'],
    roles: ORG_DOCUMENT_ROLES,
    steps: [
      {
        text: 'Entra a "Documentos": verás cada documento con su estado.',
        to: '/organizacion/documentos',
        linkLabel: 'Documentos',
      },
      {
        text: 'Sube el RUT y el certificado de existencia y representación en PDF o foto legible.',
      },
      {
        text: 'Si te falta alguno, pulsa "No lo tengo todavía": verás los pasos y puedes escribirnos.',
      },
      {
        text: 'Si el equipo observa un documento, verás el motivo; corrígelo y súbelo de nuevo.',
      },
    ],
  },
  {
    id: 'revisar-documentos',
    title: 'Revisar documentos de organizaciones',
    summary: 'El flujo del equipo de plataforma.',
    audiences: ['platform'],
    roles: PLATFORM_ROLES,
    steps: [
      {
        text: 'Abre la cola de revisión: los expedientes que más han esperado salen primero.',
        to: '/plataforma/documentos',
        linkLabel: 'Revisión de documentos',
      },
      {
        text: 'Reserva el expediente para que nadie más del equipo lo trabaje al mismo tiempo.',
      },
      {
        text: 'Abre cada documento con "Ver documento" y compáralo con los datos de la organización.',
      },
      {
        text: 'Aprueba, o explica en el motivo qué debe corregir antes de observar o rechazar.',
      },
      { text: 'Libera la reserva al terminar (si no, vence sola a los 30 minutos).' },
    ],
  },
];

/* Enlaces "Dónde se gestiona" reutilizados por varias páginas. */
const ORG_PROFILE_LINK: GuideLink = {
  to: '/organizacion',
  label: 'Mi organización: datos, WhatsApp y redes',
  roles: ORG_MEMBER_ROLES,
};
const FORMALIZATION_LINK: GuideLink = {
  to: '/organizacion/formalizacion',
  label: 'Formalización: estado de tu ESAL',
  roles: ORG_MEMBER_ROLES,
};
const DOCUMENTS_LINK: GuideLink = {
  to: '/organizacion/documentos',
  label: 'Documentos: RUT, cámara de comercio y su revisión',
  roles: ORG_DOCUMENT_ROLES,
};
const PORTAL_LINK: GuideLink = {
  to: '/organizacion/portal',
  label: 'Personalización: plantilla, colores, logo y portada',
  roles: ORG_MEMBER_ROLES,
};
const ANIMALS_LINK: GuideLink = { to: '/animales', label: 'Animales', roles: ANIMAL_VIEW_ROLES };
const ADOPTIONS_LINK: GuideLink = {
  to: '/adopciones',
  label: 'Adopciones: solicitudes por etapa',
  roles: ADOPTIONS_MANAGEMENT_ROLES,
};
const LEGAL_REP_LINK: GuideLink = {
  to: '/organizacion/representante-legal',
  label: 'Representante legal y su firma',
  roles: ORG_DOCUMENT_ROLES,
};
const SIGNERS_LINK: GuideLink = {
  to: '/organizacion/firmantes',
  label: 'Firmantes: contador o revisor fiscal',
  roles: ORG_SIGNERS_ROLES,
};
const REPORTS_LINK: GuideLink = {
  to: '/organizacion/reportes',
  label: 'Reportes',
  roles: ORG_DOCUMENT_ROLES,
};

export const PAGE_HELP: readonly PageHelp[] = [
  // ── Público ──────────────────────────────────────────────────────────────
  {
    match: /^\/$/,
    audiences: ['visitor'],
    title: 'Inicio de AdoptaFácil',
    tips: [
      'Abajo encuentras los animales disponibles de todas las organizaciones.',
      'Si eres una organización, "Registrar mi organización" es gratis.',
      'Cada sello en un portal significa un documento revisado por nuestro equipo.',
    ],
    related: [
      { to: '/adoptar', label: 'Ver animales en adopción' },
      { to: '/register', label: 'Crear una cuenta gratis' },
    ],
  },
  {
    match: /^\/$/,
    title: 'Inicio de AdoptaFácil',
    tips: [
      'Esta es la página pública: así la ve cualquier visitante.',
      'Tu panel de trabajo está en Inicio.',
    ],
    related: [{ to: '/inicio', label: 'Ir a mi panel' }],
  },
  {
    match: /^\/plantillas\//,
    title: 'Plantilla de ejemplo',
    tips: [
      'Es un portal lleno con datos de prueba: así se vería el tuyo con esta plantilla.',
      'Cambia de plantilla con las flechas de la barra superior.',
    ],
  },
  {
    match: /^\/o\/[^/]+\/animales\//,
    title: 'Ficha del animal',
    tips: [
      'Aquí ves su historia, su salud y quién lo cuida.',
      'Para adoptarlo necesitas una cuenta de persona; la solicitud la revisa la organización.',
    ],
  },
  {
    match: /^\/o\/[^/]+/,
    title: 'Portal de una organización',
    tips: [
      'Esta es la página de la organización dentro de AdoptaFácil.',
      'Los sellos verdes son documentos que nuestro equipo revisó.',
      'Si quieres conocer a un animal, abre su ficha y envía la solicitud.',
    ],
  },
  {
    match: /^\/adoptar/,
    title: 'Animales en adopción',
    tips: [
      'Filtra por especie o ciudad, o busca por nombre o raza.',
      'Abre la ficha de un animal y pulsa "Solicitar adopción": la solicitud le llega a la organización que lo cuida.',
      'Para enviar la solicitud necesitas una cuenta de persona (gratis).',
    ],
    related: [{ to: '/mis-solicitudes', label: 'Mis solicitudes' }],
  },
  {
    match: /^\/register/,
    title: 'Crear una cuenta',
    tips: [
      'Elige "Persona" si quieres adoptar u "Organización" si rescatas animales.',
      'Las organizaciones pueden empezar sin RUT ni cámara de comercio y subirlos después.',
    ],
  },
  {
    match: /^\/login/,
    title: 'Ingresar',
    tips: ['Si olvidaste tu contraseña, usa "¿Olvidaste tu contraseña?" para recibir un enlace.'],
  },
  {
    match: /^\/ayudar/,
    title: 'Cómo ayudar',
    tips: [
      'Aquí está lo que la red necesita hoy: campañas, insumos, voluntariados y la comunidad.',
      'Usa el índice de arriba para saltar a la sección que te interesa.',
      'El libro público de cada organización muestra en qué se usa lo que recibe.',
    ],
    related: [
      { to: '/campanas', label: 'Ver todas las campañas' },
      { to: '/voluntariados', label: 'Ver voluntariados' },
    ],
  },
  {
    match: /^\/para-organizaciones/,
    title: 'Para organizaciones',
    tips: [
      'Registrar tu organización es gratis y puedes empezar sin RUT ni cámara de comercio.',
      'Los planes de pago son opcionales: lo que protege al animal y la transparencia es gratis siempre.',
      'Puedes probar cualquier plantilla de portal antes de registrarte.',
    ],
    related: [{ to: '/register', label: 'Crear mi portal gratis' }],
  },
  {
    match: /^\/campanas/,
    title: 'Campañas',
    tips: [
      'Aquí ves las campañas que publican las organizaciones y su avance.',
      'Cada campaña pertenece a una organización: abre su portal para conocerla.',
    ],
  },
  {
    match: /^\/recursos/,
    title: 'Banco de recursos',
    tips: [
      'Son las cosas que las organizaciones necesitan hoy: comida, medicinas, cobijas…',
      'Elige una necesidad y pulsa "Quiero ayudar con esto": la organización coordina contigo la entrega.',
    ],
    related: [{ to: '/mis-ofertas', label: 'Mis ofertas' }],
  },
  {
    match: /^\/marketplace/,
    title: 'Marketplace',
    tips: [
      'Productos que venden las organizaciones para sostener su labor.',
      'La compra se acuerda por WhatsApp directamente con la organización, fuera de AdoptaFácil.',
    ],
  },
  {
    match: /^\/servicios/,
    title: 'Directorio de servicios',
    tips: [
      'Veterinarias, peluquerías, paseadores y tiendas. Filtra por ciudad o tipo de servicio.',
      'Si adoptaste en AdoptaFácil, mira los beneficios que te dan los negocios aliados.',
      'Si tienes un negocio, publícalo gratis desde "Negocios aliados".',
    ],
    related: [
      { to: '/negocios-aliados', label: 'Publicar mi negocio' },
      { to: '/beneficios', label: 'Beneficios por adoptar' },
    ],
  },
  {
    match: /^\/negocios-aliados/,
    title: 'Negocios aliados',
    tips: [
      'Un negocio aliado aporta a los refugios y recibe a quienes adoptan con un beneficio.',
      'Es gratis. El sello de aliado se gana con hechos comprobables y no se compra.',
    ],
    related: [{ to: '/mi-negocio', label: 'Ir a mi panel de negocio' }],
  },
  {
    match: /^\/beneficios/,
    title: 'Beneficios por adoptar',
    tips: [
      'Se activan cuando el refugio confirma la entrega de tu animal.',
      'Cada beneficio te da un código de un solo uso. El negocio no recibe tus datos.',
    ],
    related: [{ to: '/servicios', label: 'Ver el directorio' }],
  },
  {
    match: /^\/(donar|donaciones)$/,
    title: 'Donar',
    tips: [
      'Las donaciones se hacen desde el portal de cada organización: busca su botón "Donar".',
      'No necesitas una cuenta para donar.',
    ],
  },
  {
    match: /^\/donaciones\/resultado/,
    title: 'Tu donación',
    tips: [
      'Mercado Pago está confirmando tu pago. Cuando lo apruebe, te llega el comprobante por correo.',
      'No necesitas quedarte en esta página ni volver a pagar.',
    ],
  },
  {
    match: /^\/apadrinar\/resultado/,
    title: 'Tu apadrinamiento',
    tips: [
      'Mercado Pago está confirmando tu pago. Cuando lo apruebe, te avisamos por correo y en la campana.',
      'El dinero llega directo a la cuenta de la organización. No necesitas volver a pagar.',
    ],
  },
  {
    match: /^\/pagar\/guarderia\/resultado/,
    title: 'Tu pago de guardería',
    tips: [
      'Mercado Pago está confirmando tu pago. Cuando lo apruebe, el cobro queda pagado y la organización tiene tu constancia.',
      'El dinero llega directo a la cuenta de la organización. No necesitas volver a pagar.',
    ],
  },
  {
    match: /^\/pagar\/guarderia/,
    title: 'Pagar la guardería',
    tips: [
      'Aquí pagas el cobro que te compartió la organización, sin crear una cuenta. Puedes pagar todo el saldo o una parte.',
      'Pagas en Mercado Pago y el dinero llega directo a la organización. La constancia no es una factura: si la necesitas, pídesela a la organización.',
    ],
  },
  {
    match: /^\/donaciones\/comprobante/,
    title: 'Tu comprobante de donación',
    tips: [
      'Aquí ves el estado de tu donación con el enlace que te enviamos por correo; no necesitas cuenta.',
      'Si la organización emite certificado de donación, también lo encuentras aquí cuando esté listo.',
    ],
  },
  {
    match: /^\/cafe\/pedido/,
    title: 'Tu pedido de café',
    tips: [
      'Mientras Mercado Pago confirma el pago, esta página se actualiza sola.',
      'Parte de lo que pagaste va a la campaña que se muestra en el pedido.',
    ],
  },
  {
    match: /^\/cafe\/?$/,
    title: 'Café de AdoptaFácil',
    tips: [
      'Elige una presentación, la campaña que quieres apoyar y paga con Mercado Pago.',
      'Con estas ventas AdoptaFácil sigue gratis para los refugios; el 20 % del margen bruto va a la campaña que elijas.',
    ],
    related: [{ to: '/campanas', label: 'Ver campañas' }],
  },
  {
    match: /^\/tengo-para-donar/,
    title: 'Tengo algo para donar',
    tips: [
      'Describe lo que tienes (alimento, medicinas, cobijas…) y en qué ciudad está.',
      'Las organizaciones lo ven y te escriben si les sirve. La entrega la acuerdan entre ustedes.',
    ],
    related: [{ to: '/recursos', label: 'Ver necesidades de las organizaciones' }],
  },
  {
    match: /^\/invitacion/,
    title: 'Te invitaron a un equipo',
    tips: [
      'Arriba ves la organización que te invitó y tu cargo: qué podrás hacer y qué no.',
      'Crea tu cuenta o ingresa con la que ya tienes para aceptar. El menú te mostrará solo lo de tu cargo.',
      'Si el enlace venció o no lo esperabas, pídele a la organización una invitación nueva.',
    ],
  },
  {
    match: /^\/(forgot|reset-password)/,
    title: 'Recuperar tu contraseña',
    tips: [
      'Escribe el correo de tu cuenta y te enviamos un enlace para crear una contraseña nueva.',
      'Si ingresas con Google, no necesitas contraseña: usa "Continuar con Google".',
    ],
  },
  {
    match: /^\/firmar/,
    title: 'Firmar un documento',
    tips: [
      'Una organización te pidió tu firma. Revisa el documento completo antes de firmar.',
      'Nadie puede firmar a tu nombre: el enlace es personal y solo sirve una vez.',
    ],
  },
  {
    match: /^\/contabilidad-compartida/,
    title: 'Contabilidad compartida',
    tips: [
      'Una organización compartió contigo su contabilidad del mes, en modo de solo lectura.',
      'Puedes descargar el libro para revisarlo; no puedes cambiar nada.',
    ],
  },
  {
    match: /^\/organizaciones\/[^/]+\/resenas/,
    title: 'Reseñas de la organización',
    tips: [
      'Opiniones de personas que adoptaron, donaron o hicieron voluntariado con esta organización.',
      'Cada reseña pasa por moderación antes de publicarse.',
    ],
  },
  {
    match: /^\/correo\/baja/,
    title: 'Dejar de recibir correos',
    tips: [
      'Confirma y no te volvemos a enviar ese tipo de correo.',
      'Los correos de seguridad de tu cuenta y los comprobantes de pago siguen llegando.',
    ],
  },
  {
    match: /^\/legal/,
    title: 'Documentos legales',
    tips: [
      'Términos, política de datos y autorizaciones de AdoptaFácil, con su versión y fecha.',
      'Lo que aceptaste y cuándo lo ves en "Uso de mis datos".',
    ],
  },
  {
    match: /^\/verificar/,
    title: 'Verificar un certificado',
    tips: ['Escribe el código impreso en el certificado para confirmar que es auténtico.'],
  },
  {
    match: /^\/transparencia-nacional/,
    title: 'Transparencia Nacional',
    tips: [
      'Es la suma de los libros públicos de todas las organizaciones aprobadas del país.',
      'El detalle de cada organización está en su portal, en "Libro público".',
      'Nunca muestra movimientos sueltos ni datos de quienes donan.',
    ],
  },
  {
    match: /^\/guias/,
    title: 'Guías',
    tips: ['Lecturas cortas para adoptar bien y cuidar a tu animal después de la adopción.'],
  },

  // ── Persona ──────────────────────────────────────────────────────────────
  {
    match: /^\/inicio/,
    audiences: ['org'],
    title: 'Inicio de tu organización',
    tips: [
      'Aquí ves lo pendiente, las donaciones y los accesos rápidos según tu rol.',
      'La campana del encabezado reúne recordatorios clínicos y tareas.',
      'El menú lateral muestra solo lo que tu rol permite.',
    ],
    related: [ORG_PROFILE_LINK, FORMALIZATION_LINK, DOCUMENTS_LINK],
  },
  {
    match: /^\/inicio/,
    audiences: ['platform'],
    title: 'Tu inicio',
    tips: [
      'Aquí ves lo pendiente y los accesos rápidos según tu rol.',
      'Las colas del equipo están en el menú, en el grupo de plataforma.',
    ],
  },
  {
    match: /^\/inicio/,
    title: 'Tu inicio',
    tips: [
      'Aquí ves lo pendiente y los accesos rápidos.',
      'Tus solicitudes de adopción, donaciones y voluntariado están en el menú lateral.',
    ],
    related: [
      { to: '/adoptar', label: 'Buscar un animal para adoptar' },
      { to: '/mis-solicitudes', label: 'Mis solicitudes' },
    ],
  },
  {
    match: /^\/mis-adopciones\/entrega/,
    title: 'Confirma la entrega',
    tips: [
      'La organización registró que el animal ya está contigo. Revisa el resumen y confírmalo.',
      'Después lo encuentras en "Mis animales", con sus seguimientos.',
    ],
    related: [{ to: '/mis-animales', label: 'Mis animales' }],
  },
  {
    match: /^\/perfil\/completar/,
    title: 'Completa tu perfil',
    tips: ['Estos datos los necesita la organización para revisar tu solicitud de adopción.'],
  },
  {
    match: /^\/mis-solicitudes/,
    title: 'Mis solicitudes',
    tips: [
      'Aquí ves en qué etapa va cada solicitud de adopción que enviaste.',
      'Cuando te aprueben, el contrato de adopción aparece para firmarlo en línea.',
    ],
    related: [{ to: '/adoptar', label: 'Ver más animales' }],
  },
  {
    match: /^\/mis-seguimientos/,
    title: 'Mis seguimientos',
    tips: [
      'La organización te pide noticias del animal después de la adopción.',
      'Responde cada seguimiento antes de su fecha límite.',
    ],
  },
  {
    match: /^\/mis-animales/,
    title: 'Mis animales',
    tips: [
      'La ficha de cada animal que adoptaste: vacunas, cuidados y lo que recibiste en la entrega.',
    ],
  },
  {
    match: /^\/mis-donaciones/,
    title: 'Mis donaciones',
    tips: [
      'Historial de tus donaciones y sus comprobantes.',
      'Para donar otra vez, entra al portal de la organización y usa su botón "Donar".',
    ],
  },
  {
    match: /^\/apadrinar/,
    title: 'Mis apadrinamientos',
    tips: [
      'Historial de los animales que apadrinas y el estado del mes.',
      'Cuando un mes está pendiente, "Pagar este mes" lo abre en Mercado Pago; el dinero llega directo a la organización.',
      'Si se suspendió por un pago fallido, "Ponerme al día" lo reactiva al confirmarse el pago.',
      'Para apadrinar uno nuevo, abre su ficha en el portal de la organización y pulsa "Apadrinar".',
    ],
  },
  {
    match: /^\/voluntariado/,
    title: 'Voluntariado',
    tips: [
      'Explora oportunidades, inscríbete y registra tus horas.',
      'Tus certificados de voluntariado se descargan desde aquí.',
    ],
  },
  {
    match: /^\/ofrecer/,
    title: 'Ofrecer ayuda',
    tips: [
      'Se ofrece ayuda sobre una necesidad publicada: elígela en el banco de recursos.',
      'La organización recibe tu oferta y coordina contigo la entrega.',
    ],
    related: [{ to: '/recursos', label: 'Banco de recursos' }],
  },
  {
    match: /^\/mis-ofertas/,
    title: 'Mis ofertas',
    tips: ['Las donaciones físicas que ofreciste y si la organización ya las aceptó.'],
    related: [{ to: '/recursos', label: 'Ver necesidades activas' }],
  },
  {
    match: /^\/comunidad/,
    title: 'Comunidad',
    tips: [
      'Publicaciones, avisos y campañas de organizaciones y personas.',
      'Lo que publiques aparece también en "Mis publicaciones".',
    ],
    related: [{ to: '/mis-publicaciones', label: 'Mis publicaciones' }],
  },
  {
    match: /^\/mis-publicaciones/,
    title: 'Mis publicaciones',
    tips: ['Todo lo que has publicado en la comunidad.'],
    related: [{ to: '/comunidad', label: 'Ir a la comunidad' }],
  },
  {
    match: /^\/mi-negocio/,
    title: 'Panel del negocio',
    tips: [
      'Publica tu perfil, ofrece un beneficio a quien adopta y valida sus códigos aquí.',
      'Tu impacto solo cuenta lo que confirman otros: los refugios y tus códigos validados.',
      'Con el perfil publicado y un aporte o un beneficio vigente, cumples para el sello de aliado.',
    ],
    related: [
      { to: '/servicios', label: 'Ver el directorio' },
      { to: '/negocios-aliados', label: 'Cómo funciona' },
    ],
  },
  {
    match: /^\/mis-mascotas/,
    title: 'Mis mascotas',
    tips: ['Registra a tus mascotas para tener su información a mano.'],
  },
  {
    match: /^\/certificado/,
    title: 'Certificado de donación',
    tips: [
      'Se emite solo al confirmarse el pago, y solo si la organización es una ESAL con RTE vigente.',
      'Cualquiera puede comprobarlo con su código en "Verificar".',
    ],
  },
  {
    match: /^\/uso-de-mis-datos/,
    title: 'Uso de mis datos en reportes',
    tips: [
      'Tú decides si tu nombre y tu documento aparecen en los reportes y certificados de cada organización.',
    ],
  },
  {
    match: /^\/mis-autorizaciones/,
    title: 'Mis autorizaciones',
    tips: ['Las políticas y autorizaciones que aceptaste, con su versión y fecha.'],
  },
  {
    match: /^\/resenas/,
    title: 'Mis reseñas',
    tips: ['Las reseñas que enviaste a organizaciones y si ya fueron publicadas.'],
  },

  // ── Organización ─────────────────────────────────────────────────────────
  {
    match: /^\/organizacion\/formalizacion/,
    title: 'Formalización',
    tips: [
      'Muestra en qué estado formal está tu organización y su historial.',
      'Solo el propietario puede avanzar o retroceder el estado.',
      'Si no puedes avanzar, el aviso dice qué falta: casi siempre un documento por subir o aprobar en "Documentos".',
    ],
    related: [DOCUMENTS_LINK, LEGAL_REP_LINK],
  },
  {
    match: /^\/organizacion\/documentos(\/|$)/,
    title: 'Documentos de la organización',
    tips: [
      'Cada documento muestra su estado: pendiente, en revisión, observado, aprobado o rechazado.',
      'Si te falta un documento, pulsa "No lo tengo todavía" para ver cómo conseguirlo.',
      'Cuando un documento es aprobado, aparece como sello en tu portal público.',
    ],
    related: [FORMALIZATION_LINK, LEGAL_REP_LINK],
  },
  {
    match: /^\/organizacion\/representante-legal/,
    title: 'Representante legal',
    tips: [
      'Quién firma los documentos de la organización.',
      'Cada persona registra su propia firma con su propia cuenta: nadie firma por otro.',
    ],
    related: [SIGNERS_LINK, REPORTS_LINK],
  },
  {
    match: /^\/organizacion\/firmantes/,
    title: 'Firmantes',
    tips: [
      'Vincula a tu contador o revisor fiscal; ellos crean su propia cuenta y contraseña.',
      'Tú los vinculas y tú los revocas cuando quieras.',
    ],
    related: [REPORTS_LINK, LEGAL_REP_LINK],
  },
  {
    match: /^\/organizacion\/documentos-por-firmar/,
    title: 'Documentos por firmar',
    tips: ['Revisa cada borrador y apruébalo con tu propia cuenta: nadie puede firmar por ti.'],
    related: [LEGAL_REP_LINK],
  },
  {
    match: /^\/organizacion\/reportes/,
    title: 'Reportes',
    tips: [
      'Informes de donaciones y de servicio social listos para firmar, enviar y verificar.',
      'Antes de firmar, registra al representante legal y a tus firmantes.',
    ],
    related: [LEGAL_REP_LINK, SIGNERS_LINK],
  },
  {
    match: /^\/organizacion\/portal/,
    title: 'Personalizar tu portal',
    tips: [
      'Elige plantilla, colores, logo y portada; la vista previa muestra cómo se verá.',
      'Usa una portada horizontal con buena luz: el texto se pinta encima.',
      'Nombre, descripción, WhatsApp y redes se editan en "Mi organización", no aquí.',
    ],
    related: [ORG_PROFILE_LINK],
  },
  {
    match: /^\/organizacion\/campanas/,
    title: 'Campañas de recaudación',
    tips: [
      'Crea una campaña con su meta; el avance se ve en tu portal y en "Campañas".',
      'Una historia corta y una buena foto ayudan más que un texto largo.',
    ],
  },
  {
    match: /^\/organizacion\/recursos/,
    title: 'Necesidades (banco de recursos)',
    tips: [
      'Publica lo que necesitas: aparece en tu portal y en el banco de recursos público.',
      'Las ofertas de ayuda que recibas llegan aquí para aceptarlas y coordinar la entrega.',
    ],
  },
  {
    match: /^\/organizacion\/marketplace/,
    title: 'Marketplace',
    tips: [
      'Publica productos físicos de tu organización.',
      'El contacto y la venta ocurren por el WhatsApp de tu organización, fuera de la plataforma.',
    ],
    related: [ORG_PROFILE_LINK],
  },
  {
    match: /^\/organizacion\/voluntariado/,
    title: 'Gestión de voluntariado',
    tips: ['Publica oportunidades de voluntariado y gestiona inscripciones, horas y certificados.'],
  },
  {
    match: /^\/organizacion\/libro-publico/,
    title: 'Libro público',
    tips: [
      'Registra lo que recibes y lo que gastas: se ve en tu portal, en "Transparencia".',
      'Las donaciones en línea aparecen solas.',
    ],
  },
  {
    match: /^\/organizacion\/resenas/,
    title: 'Reseñas de tu portal',
    tips: ['Las reseñas que dejan en tu portal pasan por moderación antes de publicarse.'],
  },
  {
    match: /^\/organizacion\/apadrinamientos/,
    title: 'Apadrinamientos recibidos',
    tips: ['Planes activos por animal y sus padrinos. Los planes se crean desde "Animales".'],
    related: [ANIMALS_LINK],
  },
  {
    match: /^\/organizacion\/anuncios/,
    title: 'Anuncios urgentes',
    tips: ['Escribe a tus donantes, adoptantes y voluntarios cuando algo no puede esperar.'],
  },
  {
    match: /^\/organizacion\/contabilidad/,
    title: 'Contabilidad: libros del mes',
    tips: [
      'Aquí se ordena mes a mes lo que entró por donaciones: cada pago, reembolso o contracargo confirmado por Mercado Pago.',
      'Plan Gratis: descargas el libro del mes en Excel o CSV con folio, fecha, tipo y valor, más los totales del mes.',
      'En todos los planes: la conciliación del mes contra Mercado Pago.',
      'Planes Crece y Pro: además el paquete completo para tu contador, con comisión y neto, forma de pago, destinación y los donantes que autorizaron identificarse, el cierre del mes y el envío para firma.',
      'Cerrar el mes lo deja sellado: lo que llegue después se registra como ajuste del mes siguiente. AdoptaFácil prepara la información; la contabilidad oficial le corresponde a tu contador.',
    ],
    related: [REPORTS_LINK, SIGNERS_LINK],
  },
  {
    match: /^\/organizacion\/miembros/,
    title: 'Miembros del equipo',
    tips: [
      'Invita a tu equipo por correo y elige su rol: cada persona ve en el menú solo lo que su rol permite.',
      'La invitación llega con un enlace; quien la acepta entra directo a tu organización con ese rol.',
      'Puedes cambiar el rol o retirar a alguien cuando quieras.',
    ],
  },
  {
    match: /^\/organizacion\/custodia/,
    title: 'Custodia y guardería',
    tips: [
      'Gestiona la guardería: animales que cuidas, sus vencimientos, pagos, contratos y plantillas.',
      'Cada contrato y movimiento queda documentado para que todos tengan el mismo soporte.',
      'Si enciendes el pago en línea, cada cobro tiene un enlace para que el responsable pague por Mercado Pago a la cuenta de la organización.',
    ],
    related: [ANIMALS_LINK],
  },
  {
    match: /^\/reportes-animales/,
    title: 'Reportes de animales',
    tips: [
      'Reporte consolidado de los animales de tu organización y reporte individual de cada uno.',
      'Descárgalos en PDF, CSV o Excel para rendir cuentas o compartirlos.',
    ],
    related: [ANIMALS_LINK],
  },
  {
    match: /^\/organizacion\/transparencia-nacional/,
    title: 'Transparencia nacional',
    tips: [
      'Es la suma de los libros públicos de todas las organizaciones aprobadas del país.',
      'Tus movimientos suman aquí en cuanto los registras en tu libro público.',
      'Cualquiera puede verlo sin cuenta, y nunca muestra datos de quienes donan.',
    ],
  },
  {
    match: /^\/organizacion\/plan/,
    title: 'Plan y facturación',
    tips: [
      'Lo que protege a los animales y la transparencia es gratis siempre.',
      'Los planes de pago son opcionales: suman marca, alcance y comodidad.',
    ],
  },
  {
    match: /^\/organizacion$/,
    title: 'Mi organización',
    tips: [
      'Completa ciudad, descripción y redes: es lo primero que lee quien visita tu portal.',
      'El número de WhatsApp que pongas aquí aparece como botón de contacto en tu portal, y es a donde escriben tus visitantes.',
      'Desde la barra de arriba llegas a Formalización, Representante legal y Personalización.',
    ],
    related: [FORMALIZATION_LINK, PORTAL_LINK, DOCUMENTS_LINK],
  },
  {
    match: /^\/donaciones-recibidas/,
    title: 'Donaciones recibidas',
    tips: [
      'Las donaciones que llegaron a tu organización y su estado.',
      'Los certificados se emiten solos al confirmarse cada pago, si tu ESAL tiene RTE vigente.',
    ],
    related: [REPORTS_LINK],
  },
  {
    match: /^\/mi-trabajo/,
    title: 'Mi trabajo',
    tips: [
      'Tus tareas y los animales que el equipo dejó a tu cargo.',
      'Registra cada cuidado (paseo, alimentación, limpieza u observación): el veterinario y el equipo lo ven en la ficha.',
      'Si coordinas, desde aquí encargas tareas y animales a otras personas del equipo.',
    ],
  },
  {
    match: /^\/recordatorios/,
    title: 'Recordatorios',
    tips: ['Vacunas y tratamientos que se acercan, según el expediente clínico de cada animal.'],
    related: [ANIMALS_LINK],
  },
  {
    match: /^\/animales\/[^/]+/,
    title: 'Detalle del animal',
    tips: [
      'Mantén al día el expediente clínico: vacunas, desparasitación y esterilización.',
      'Los recordatorios clínicos te avisan lo próximo que toca.',
    ],
  },
  {
    match: /^\/animales/,
    title: 'Animales',
    tips: [
      'Aquí gestionas todos los animales de tu organización.',
      'Solo los animales disponibles para adopción aparecen en el portal público.',
    ],
    related: [ADOPTIONS_LINK],
  },
  {
    match: /^\/adopciones\/contratos\//,
    title: 'Contrato de adopción',
    tips: [
      'El contrato queda válido cuando lo firman la organización y quien adopta.',
      'Lee las condiciones con calma antes de firmar.',
    ],
  },
  {
    match: /^\/adopciones\/solicitar/,
    title: 'Solicitar adopción',
    tips: [
      'Responde con calma: la organización usa estas respuestas para conocerte.',
      'Después sigue el estado en "Mis solicitudes".',
    ],
  },
  {
    match: /^\/adopciones/,
    title: 'Solicitudes de adopción',
    tips: [
      'Cada columna es una etapa: mueve la solicitud a medida que avanzas.',
      'Antes de aprobar, revisa las respuestas y conversa con quien quiere adoptar.',
    ],
    related: [ANIMALS_LINK],
  },

  // ── Plataforma ───────────────────────────────────────────────────────────
  {
    match: /^\/plataforma\/documentos/,
    title: 'Revisión de documentos',
    tips: [
      'Reserva un expediente antes de decidir; la reserva vence sola a los 30 minutos.',
      'Observar y rechazar exigen un motivo que la organización va a leer.',
    ],
    related: [
      { to: '/plataforma/organizaciones', label: 'Aprobar organizaciones', roles: PLATFORM_ROLES },
    ],
  },
  {
    match: /^\/plataforma\/organizaciones-duplicadas/,
    title: 'Organizaciones duplicadas',
    tips: ['Posibles registros repetidos de una misma organización.'],
  },
  {
    match: /^\/plataforma\/organizaciones/,
    title: 'Aprobar organizaciones',
    tips: [
      'Aprobar hace público el portal de la organización.',
      'Revisa antes sus documentos en "Revisión de documentos".',
    ],
    related: [
      { to: '/plataforma/documentos', label: 'Revisión de documentos', roles: PLATFORM_ROLES },
    ],
  },
  {
    match: /^\/perdidos\/publicar/,
    title: 'Publicar un aviso',
    tips: [
      'Pon fotos claras, el barrio y la fecha: es lo que más ayuda a reconocerlo.',
      'Tu teléfono no sale en público: solo lo ve quien inicia sesión, y queda registrado.',
      'El aviso dura 30 días; lo renuevas desde "Perdidos y encontrados" en tu menú.',
    ],
    related: [{ to: '/mis-avisos', label: 'Mis avisos' }],
  },
  {
    match: /^\/perdidos/,
    title: 'Perdidos y encontrados',
    tips: [
      'Nunca pagues por adelantado para "recuperar" un animal: así funcionan las estafas.',
      'Si algo te parece falso, usa "Reportar" en el aviso.',
      'Descarga el cartel o compártelo por WhatsApp para que llegue más lejos.',
    ],
    related: [{ to: '/perdidos/publicar', label: 'Publicar un aviso' }],
  },
  {
    match: /^\/mis-avisos/,
    title: 'Mis avisos',
    tips: [
      'Cuando el animal vuelva a casa, márcalo: el teléfono deja de mostrarse.',
      'Renueva el aviso si sigues buscando; si no, ciérralo.',
    ],
    related: [{ to: '/perdidos/publicar', label: 'Publicar otro aviso' }],
  },
  {
    match: /^\/plataforma\/(comunidad|servicios|resenas|perdidos)/,
    title: 'Moderación',
    tips: ['Revisa lo nuevo o lo reportado antes de que aparezca en público.'],
  },
  {
    match: /^\/plataforma\/equipo/,
    title: 'Equipo y seguridad',
    tips: ['Tareas, aprobaciones y actividad del equipo. Lo que ves aquí solo lo ve el equipo.'],
  },
  {
    match: /^\/plataforma\/correos/,
    title: 'Correos',
    tips: ['Las plantillas de los correos que envía la plataforma.'],
  },
  {
    match: /^\/plataforma/,
    title: 'Plataforma',
    tips: [
      'Herramientas del equipo de AdoptaFácil. Las colas pendientes están en el menú lateral.',
    ],
  },
];

export const GENERIC_HELP: PageHelp = {
  match: /.*/,
  title: 'Ayuda',
  tips: [
    'Usa "Guías paso a paso" para las tareas más comunes.',
    'En "¿A dónde voy?" tienes el mapa de lo que puedes hacer con tu cuenta.',
    'Si te atascas, escríbenos por WhatsApp o correo.',
  ],
};

/**
 * Ayuda de la ruta actual. Con `audiences`, se salta las entradas escritas
 * para otro tipo de cuenta (p. ej. el inicio de una organización frente al de
 * una persona); sin ellas, gana la primera que coincide con la ruta.
 */
export function helpForPath(pathname: string, audiences?: ReadonlySet<GuideAudience>): PageHelp {
  return (
    PAGE_HELP.find(
      (help) =>
        help.match.test(pathname) &&
        (!help.audiences || !audiences || help.audiences.some((a) => audiences.has(a))),
    ) ?? GENERIC_HELP
  );
}

export interface MapEntry {
  to: string;
  label: string;
  description?: string;
}

/** Mapa para visitantes. Los módulos apagados se filtran en el componente. */
export const PUBLIC_MAP: readonly MapEntry[] = [
  {
    to: '/adoptar',
    label: 'Animales en adopción',
    description: 'Todos los animales disponibles.',
  },
  { to: '/campanas', label: 'Campañas', description: 'Campañas activas de las organizaciones.' },
  {
    to: '/cafe',
    label: 'Café de AdoptaFácil',
    description: 'Compra en línea; sostiene la plataforma gratis para los refugios.',
  },
  { to: '/recursos', label: 'Banco de recursos' },
  { to: '/marketplace', label: 'Marketplace' },
  {
    to: '/para-organizaciones',
    label: 'Para organizaciones',
    description: 'Qué ofrece AdoptaFácil a refugios y rescatistas.',
  },
  { to: '/register', label: 'Crear una cuenta', description: 'Persona u organización, gratis.' },
  { to: '/login', label: 'Ingresar' },
];

/** Descripción de una línea para las entradas del menú autenticado. */
export const MAP_DESCRIPTIONS: Record<string, string> = {
  '/inicio': 'Lo pendiente y los accesos rápidos.',
  '/organizacion': 'Perfil, contacto y portal de tu organización.',
  '/organizacion/documentos': 'RUT, cámara de comercio y su revisión.',
  '/animales': 'Fichas y expediente clínico.',
  '/adopciones': 'Solicitudes de adopción por etapa.',
  '/mis-solicitudes': 'Tus solicitudes de adopción.',
  '/organizacion/campanas': 'Campañas de tu organización.',
  '/plataforma/documentos': 'Cola de revisión documental.',
  '/plataforma/organizaciones-duplicadas': 'Posibles registros repetidos.',
};
