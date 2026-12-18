import { Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Skeleton } from '@adoptafacil/ui';
import { RequireAuth, RequireRoles } from '../auth';
import { OnMainDomain } from '../auth/on-main-domain';
import { FeatureRouteGate } from '../capabilities';
import { AppLayout } from '../layout';
import {
  ADOPTIONS_MANAGEMENT_ROLES,
  ANIMAL_VIEW_ROLES,
  CAMPAIGNS_VIEW_ROLES,
  COMMUNITY_MODERATION_ROLES,
  DONATIONS_MANAGEMENT_ROLES,
  MARKETPLACE_VIEW_ROLES,
  ORG_DOCUMENTS_ROLES,
  ORG_SIGNERS_ROLES,
  ORG_SIGNING_ROLES,
  ORG_PLAN_ROLES,
  ORG_MEMBERS_ROLES,
  ORG_MEMBER_ROLES,
  ORG_REVIEWS_ROLES,
  ORG_LEDGER_ROLES,
  CUSTODY_VIEW_ROLES,
  PLATFORM_ADMIN_DASHBOARD_ROLES,
  PLATFORM_DOCUMENTS_ROLES,
  PLATFORM_DUPLICATES_ROLES,
  PLATFORM_PLANS_ROLES,
  PLATFORM_COFFEE_ROLES,
  PLATFORM_REVIEWS_ROLES,
  PLATFORM_SUPER_ADMIN_DASHBOARD_ROLES,
  PLATFORM_TEAM_ROLES,
  TEAM_WORK_ROLES,
  RESOURCE_VIEW_ROLES,
  RESOURCE_MANAGE_ROLES,
  SPONSORSHIP_VIEW_ROLES,
  VOLUNTEERING_VIEW_ROLES,
} from '../navigation';
import { AdoptPage, GeneralPortalPage } from '../../features/catalog';
import { GuidePage, GuidesIndexPage } from '../../features/guias';
import { HomePage } from '../../features/_layout';
import { NotFoundRoute, PublicNotFoundPage } from '../errors';
import { WelcomeNotice, LoginPage } from '../../features/auth';
import { PublicAnimalDetailPage } from '../../features/portals/pages/public-animal-detail-page';
import { usePortalSubdomainSlug } from '../../features/portals/use-portal-subdomain-slug';
import { LegalAcceptanceGate, LegalIndexPage, MyAuthorizationsPage } from '../../features/legal';
import { lazyPage } from './lazy-page';
import { CoffeeOrLegacyShareLink, SharedPostLink } from './short-links';

// Pantallas que se cargan al visitarlas (fuera del paquete inicial).
// Portales de organización: plantillas pesadas que solo usa quien visita uno.
const OrgPublicPage = lazyPage(
  () => import('../../features/portals/pages/org-public-page'),
  'OrgPublicPage',
);
const PortalThemePage = lazyPage(
  () => import('../../features/portals/pages/portal-theme-page'),
  'PortalThemePage',
);
// Cuenta: registro, recuperación, invitaciones y completar perfil.
const RegisterPage = lazyPage(
  () => import('../../features/auth/pages/register-page'),
  'RegisterPage',
);
const ForgotPasswordPage = lazyPage(
  () => import('../../features/auth/pages/forgot-password-page'),
  'ForgotPasswordPage',
);
const ResetPasswordPage = lazyPage(
  () => import('../../features/auth/pages/reset-password-page'),
  'ResetPasswordPage',
);
const VerifyEmailPage = lazyPage(
  () => import('../../features/auth/pages/verify-email-page'),
  'VerifyEmailPage',
);
const AcceptInvitationPage = lazyPage(
  () => import('../../features/auth/pages/accept-invitation-page'),
  'AcceptInvitationPage',
);
const CompleteProfilePage = lazyPage(
  () => import('../../features/auth/pages/complete-profile-page'),
  'CompleteProfilePage',
);
// Textos legales: todas las versiones publicadas pesan más de 140 KB.
const LegalDocumentPage = lazyPage(
  () => import('../../features/legal/pages/legal-document-page'),
  'LegalDocumentPage',
);
const NationalTransparencyPublicPage = lazyPage(
  () => import('../../features/transparency/pages/national-transparency-public-page'),
  'NationalTransparencyPublicPage',
);
// Páginas que salieron de la landing para que la portada sea corta.
const loadLandingPages = () => import('../../features/landing/pages');
const HelpPage = lazyPage(loadLandingPages, 'HelpPage');
const OrganizationsPage = lazyPage(loadLandingPages, 'OrganizationsPage');
const TemplateDemoPage = lazyPage(
  () => import('../../features/portals/pages/template-demo-page'),
  'TemplateDemoPage',
);
const OrgDonateRedirectPage = lazyPage(
  () => import('../../features/portals/pages/org-donate-redirect-page'),
  'OrgDonateRedirectPage',
);
const OrgQrRedirectPage = lazyPage(
  () => import('../../features/portals/pages/org-qr-redirect-page'),
  'OrgQrRedirectPage',
);
const loadOrg = () => import('../../features/org');
const NationalTransparencyPage = lazyPage(loadOrg, 'NationalTransparencyPage');
const OrgDocumentsPage = lazyPage(loadOrg, 'OrgDocumentsPage');
const OrgPlanPage = lazyPage(loadOrg, 'OrgPlanPage');
const OrgMembersPage = lazyPage(loadOrg, 'OrgMembersPage');
const OrgAnnouncementsPage = lazyPage(loadOrg, 'OrgAnnouncementsPage');
const OrgFormalizationPage = lazyPage(loadOrg, 'OrgFormalizationPage');
const OrgLegalRepresentativePage = lazyPage(loadOrg, 'OrgLegalRepresentativePage');
const OrgProfilePage = lazyPage(loadOrg, 'OrgProfilePage');
const OrgReportsPage = lazyPage(loadOrg, 'OrgReportsPage');
const OrgSignersPage = lazyPage(loadOrg, 'OrgSignersPage');
const OrgSigningInboxPage = lazyPage(loadOrg, 'OrgSigningInboxPage');
const SignatureRequestPage = lazyPage(loadOrg, 'SignatureRequestPage');
const OrgAccountingPage = lazyPage(loadOrg, 'OrgAccountingPage');
const AccountingSharePage = lazyPage(loadOrg, 'AccountingSharePage');
const PlatformAdminDashboardPage = lazyPage(loadOrg, 'PlatformAdminDashboardPage');
const PlatformBannerPage = lazyPage(loadOrg, 'PlatformBannerPage');
const PlatformDocumentsReviewPage = lazyPage(loadOrg, 'PlatformDocumentsReviewPage');
const PlatformDuplicatesReviewPage = lazyPage(loadOrg, 'PlatformDuplicatesReviewPage');
const PlatformOrganizationsReviewPage = lazyPage(loadOrg, 'PlatformOrganizationsReviewPage');
const PlatformPlansPage = lazyPage(loadOrg, 'PlatformPlansPage');
const PlatformReviewsReviewPage = lazyPage(loadOrg, 'PlatformReviewsReviewPage');
const PlatformSuperAdminDashboardPage = lazyPage(loadOrg, 'PlatformSuperAdminDashboardPage');
const loadCampaigns = () => import('../../features/campaigns');
const CampaignDetailPage = lazyPage(loadCampaigns, 'CampaignDetailPage');
const CampaignsPage = lazyPage(loadCampaigns, 'CampaignsPage');
const PublicCampaignDetailPage = lazyPage(loadCampaigns, 'PublicCampaignDetailPage');
const PublicCampaignsPage = lazyPage(loadCampaigns, 'PublicCampaignsPage');
const loadResources = () => import('../../features/resources');
const MyResourceOffersPage = lazyPage(loadResources, 'MyResourceOffersPage');
const OfferResourcePage = lazyPage(loadResources, 'OfferResourcePage');
const OpenOfferPage = lazyPage(loadResources, 'OpenOfferPage');
const OpenOffersBoardPage = lazyPage(loadResources, 'OpenOffersBoardPage');
const PublicResourceDetailPage = lazyPage(loadResources, 'PublicResourceDetailPage');
const PublicResourcesPage = lazyPage(loadResources, 'PublicResourcesPage');
const ResourceNeedDetailPage = lazyPage(loadResources, 'ResourceNeedDetailPage');
const ResourcesPage = lazyPage(loadResources, 'ResourcesPage');
const loadMarketplace = () => import('../../features/marketplace');
const MarketplacePage = lazyPage(loadMarketplace, 'MarketplacePage');
const ProductDetailPage = lazyPage(loadMarketplace, 'ProductDetailPage');
const PublicMarketplacePage = lazyPage(loadMarketplace, 'PublicMarketplacePage');
const PublicProductDetailPage = lazyPage(loadMarketplace, 'PublicProductDetailPage');
const loadCommunity = () => import('../../features/community');
const CommunityFeedPage = lazyPage(loadCommunity, 'CommunityFeedPage');
const PublicPostPage = lazyPage(loadCommunity, 'PublicPostPage');
const CommunityModerationPage = lazyPage(loadCommunity, 'CommunityModerationPage');
const MyPostsPage = lazyPage(loadCommunity, 'MyPostsPage');
const PostDetailPage = lazyPage(loadCommunity, 'PostDetailPage');
const MyPetsPage = lazyPage(loadCommunity, 'MyPetsPage');
const MyServicesPage = lazyPage(loadCommunity, 'MyServicesPage');
const ServiceDetailPage = lazyPage(loadCommunity, 'ServiceDetailPage');
const ServicesDirectoryPage = lazyPage(loadCommunity, 'ServicesDirectoryPage');
const BusinessAlliesPage = lazyPage(loadCommunity, 'BusinessAlliesPage');
const AdopterBenefitsPage = lazyPage(loadCommunity, 'AdopterBenefitsPage');
const ServicesModerationPage = lazyPage(loadCommunity, 'ServicesModerationPage');
const loadLostFound = () => import('../../features/lost-found');
const LostFoundPage = lazyPage(loadLostFound, 'LostFoundPage');
const LostFoundDetailPage = lazyPage(loadLostFound, 'LostFoundDetailPage');
const PublishLostFoundPage = lazyPage(loadLostFound, 'PublishLostFoundPage');
const MyLostFoundPage = lazyPage(loadLostFound, 'MyLostFoundPage');
const LostFoundModerationPage = lazyPage(loadLostFound, 'LostFoundModerationPage');
const loadAnimals = () => import('../../features/animals');
const AnimalsPage = lazyPage(loadAnimals, 'AnimalsPage');
const RemindersInboxPage = lazyPage(loadAnimals, 'RemindersInboxPage');
const loadCoffee = () => import('../../features/coffee');
const PublicCoffeePage = lazyPage(loadCoffee, 'PublicCoffeePage');
const CoffeeOrderPage = lazyPage(loadCoffee, 'CoffeeOrderPage');
const CoffeeShopPage = lazyPage(loadCoffee, 'CoffeeShopPage');
const PlatformCoffeePage = lazyPage(loadCoffee, 'PlatformCoffeePage');
const loadPlatformTeam = () => import('../../features/platform-team/pages/platform-team-page');
const PlatformTeamPage = lazyPage(loadPlatformTeam, 'PlatformTeamPage');
const loadAdoptions = () => import('../../features/adoptions');
const AdoptionContractPage = lazyPage(loadAdoptions, 'AdoptionContractPage');
const AdoptionRequestPage = lazyPage(loadAdoptions, 'AdoptionRequestPage');
const AdoptionsKanbanPage = lazyPage(loadAdoptions, 'AdoptionsKanbanPage');
const MyAdoptionRequestsPage = lazyPage(loadAdoptions, 'MyAdoptionRequestsPage');
const MyFollowUpsPage = lazyPage(loadAdoptions, 'MyFollowUpsPage');
const MyAnimalsPage = lazyPage(loadAdoptions, 'MyAnimalsPage');
const DeliveryConfirmPage = lazyPage(loadAdoptions, 'DeliveryConfirmPage');
const loadConsents = () => import('../../features/consents');
const ThirdPartyConsentsPage = lazyPage(loadConsents, 'ThirdPartyConsentsPage');
const loadDonations = () => import('../../features/donations');
const DonatePage = lazyPage(loadDonations, 'DonatePage');
const DonationAccessPage = lazyPage(loadDonations, 'DonationAccessPage');
const DonationResultPage = lazyPage(loadDonations, 'DonationResultPage');
const MyDonationsPage = lazyPage(loadDonations, 'MyDonationsPage');
const ReceivedDonationsPage = lazyPage(loadDonations, 'ReceivedDonationsPage');
const loadSponsorships = () => import('../../features/sponsorships');
const SponsorPage = lazyPage(loadSponsorships, 'SponsorPage');
const SponsorshipsPage = lazyPage(loadSponsorships, 'SponsorshipsPage');
const SponsorshipResultPage = lazyPage(loadSponsorships, 'SponsorshipResultPage');
const loadNotifications = () => import('../../features/notifications');
const EmailUnsubscribePage = lazyPage(loadNotifications, 'EmailUnsubscribePage');
const PlatformEmailTemplateEditorPage = lazyPage(
  loadNotifications,
  'PlatformEmailTemplateEditorPage',
);
const PlatformEmailTemplatesPage = lazyPage(loadNotifications, 'PlatformEmailTemplatesPage');
const loadCertificates = () => import('../../features/certificates');
const CertificateEmissionPage = lazyPage(loadCertificates, 'CertificateEmissionPage');
const CertificateVerificationPage = lazyPage(loadCertificates, 'CertificateVerificationPage');
const loadTeam = () => import('../../features/team');
const MyWorkPage = lazyPage(loadTeam, 'MyWorkPage');
const loadVolunteering = () => import('../../features/volunteering');
const MyVolunteeringPage = lazyPage(loadVolunteering, 'MyVolunteeringPage');
const PublicVolunteeringPage = lazyPage(loadVolunteering, 'PublicVolunteeringPage');
const VolunteerOpportunitiesPage = lazyPage(loadVolunteering, 'VolunteerOpportunitiesPage');
const VolunteerOpportunityDetailPage = lazyPage(loadVolunteering, 'VolunteerOpportunityDetailPage');
const loadReputation = () => import('../../features/reputation');
const MyReviewsPage = lazyPage(loadReputation, 'MyReviewsPage');
const loadLedger = () => import('../../features/ledger');
const OrgLedgerPage = lazyPage(loadLedger, 'OrgLedgerPage');
const loadCustody = () => import('../../features/custody');
const OrgCustodyPage = lazyPage(loadCustody, 'OrgCustodyPage');
const AnimalReportsPage = lazyPage(loadCustody, 'AnimalReportsPage');
const CustodyPayPage = lazyPage(loadCustody, 'CustodyPayPage');
const CustodyPayResultPage = lazyPage(loadCustody, 'CustodyPayResultPage');
const OrgReviewsPage = lazyPage(loadReputation, 'OrgReviewsPage');
const OrganizationReputationPage = lazyPage(loadReputation, 'OrganizationReputationPage');
const AnimalDetailPage = lazyPage(() => import('../pages/animal-detail-page'), 'AnimalDetailPage');

/**
 * Route tree for the shell.
 *
 *   /                          → PUBLIC general portal (F-LANDING-01, M14, RF25):
 *                                the platform's front door — consolidated animal
 *                                catalog across every org, login/register access,
 *                                no session required. A user WITH a session who
 *                                lands here is redirected to /inicio (their shell)
 *                                by the page itself (`useSession().status`).
 *   /login, /register, /forgot → public (auth screens, M02 / T-023)
 *   /inicio                    → the authenticated shell's home (protected;
 *                                was the index route before F-LANDING-01 claimed
 *                                "/" for the public portal — moved, not removed).
 *   everything else            → protected by <RequireAuth>, rendered inside the
 *                                <AppLayout> shell (sidebar + header + indicator)
 *
 * Protected sections whose real screens haven't landed yet just aren't routed/
 * navigable (T-065, pre-demo) instead of rendering a stale placeholder — module
 * owners add the real route (and its nav entry) when the screen exists.
 *
 * Exposed as an element (not a data router) so tests can mount it under a
 * <MemoryRouter initialEntries={…}> to exercise public vs protected routing.
 */
/**
 * Pantallas diferidas que conviene bajar en cuanto la persona muestra la
 * intención de ir (apunta o toca el enlace): así, al hacer clic, la pantalla
 * ya está y la transición es inmediata. Solo los recorridos más usados; el
 * resto se baja al visitarlo, como siempre. Lo usa `IntentPreloader`.
 */
export const ROUTE_PRELOADS: ReadonlyArray<readonly [pattern: string, page: unknown]> = [
  // Público
  ['/o/:slug', OrgPublicPage],
  ['/o/:slug/donar', OrgDonateRedirectPage],
  ['/donar', OrgDonateRedirectPage],
  ['/register', RegisterPage],
  ['/forgot', ForgotPasswordPage],
  ['/invitacion', AcceptInvitationPage],
  ['/legal/:slug/*', LegalDocumentPage],
  ['/ayudar', HelpPage],
  ['/para-organizaciones', OrganizationsPage],
  ['/plantillas/:id', TemplateDemoPage],
  ['/transparencia-nacional', NationalTransparencyPublicPage],
  ['/campanas/*', PublicCampaignsPage],
  ['/recursos/*', PublicResourcesPage],
  ['/marketplace/*', PublicMarketplacePage],
  ['/voluntariados', PublicVolunteeringPage],
  ['/servicios/*', ServicesDirectoryPage],
  ['/verificar/*', CertificateVerificationPage],
  ['/cafe/*', CoffeeShopPage],
  // Panel
  ['/organizacion/*', OrgProfilePage],
  ['/plataforma/*', PlatformAdminDashboardPage],
  ['/animales/*', AnimalsPage],
  ['/adopciones/*', AdoptionsKanbanPage],
  ['/mis-solicitudes', MyAdoptionRequestsPage],
  ['/mis-donaciones', MyDonationsPage],
  ['/donaciones-recibidas', ReceivedDonationsPage],
  ['/comunidad/*', CommunityFeedPage],
  ['/voluntariado', MyVolunteeringPage],
  ['/apadrinar', SponsorPage],
  ['/mis-ofertas', MyResourceOffersPage],
];

export function AppRoutes() {
  // Real portal subdomains (F-1, M14): when the current host resolves to an
  // organization (`<subdomain>.<VITE_PORTAL_BASE_DOMAIN>`), "/" renders that
  // org's rich portal instead of the general consolidated catalog. Every
  // other route (including `/o/:slug` itself) is UNCHANGED — a portal-internal
  // link like `/o/<slug>/animales/<id>` still resolves normally on that same
  // host, so nothing downstream needs to know about subdomains at all. Hosts
  // that don't resolve to an org (`status: 'none'` — bare domain, www/app,
  // localhost, staging previews, or no `VITE_PORTAL_BASE_DOMAIN` configured)
  // render the app exactly as before.
  const portalSubdomain = usePortalSubdomainSlug();

  if (portalSubdomain.status === 'loading') {
    return <Skeleton className="h-screen w-full" />;
  }
  if (portalSubdomain.status === 'not-found') {
    return (
      <PublicNotFoundPage
        title="Organización no encontrada"
        message="Esta dirección no corresponde a ninguna organización activa. Puede que haya cambiado o que su portal aún no esté publicado."
      />
    );
  }

  return (
    // Ola 1 (R1-1): switched-off modules render "not found" before any route.
    <FeatureRouteGate>
      {/* Bienvenida / "seguimos donde ibas", una sola vez tras entrar. */}
      <WelcomeNotice />
      {/* Las pantallas privadas llegan en su propio archivo (ver lazy-page.ts). */}
      <Suspense fallback={<Skeleton className="h-screen w-full" />}>
        <Routes>
          {/* Public general portal (F-LANDING-01) — the platform's entry point.
          On a real organization subdomain (portalSubdomain.status === 'ready')
          this renders that org's rich portal instead (F-1, M14). */}
          <Route
            path="/"
            element={
              portalSubdomain.status === 'ready' ? (
                <OrgPublicPage slugOverride={portalSubdomain.slug} />
              ) : (
                <GeneralPortalPage />
              )
            }
          />
          {/* Listado público de adopción con URLs limpias por especie y ciudad
          (rediseño 2026-10): /adoptar, /adoptar/perros, /adoptar/perros/bogota. */}
          <Route path="/adoptar" element={<AdoptPage />} />
          {/* Lo que la red necesita hoy y la página para organizaciones (2026-11). */}
          <Route path="/ayudar" element={<HelpPage />} />
          <Route path="/para-organizaciones" element={<OrganizationsPage />} />
          <Route path="/adoptar/:especie" element={<AdoptPage />} />
          <Route path="/adoptar/:especie/:ciudad" element={<AdoptPage />} />
          {/* Guías públicas de adopción (SEO, rediseño 2026-10). */}
          <Route path="/guias" element={<GuidesIndexPage />} />
          {/* Transparencia Nacional (punto 22): el consolidado del país, sin cuenta. */}
          <Route path="/transparencia-nacional" element={<NationalTransparencyPublicPage />} />
          <Route path="/guias/:slug" element={<GuidePage />} />
          {/* Public auth screens */}
          <Route
            path="/login"
            element={
              <OnMainDomain>
                <LoginPage />
              </OnMainDomain>
            }
          />
          <Route
            path="/register"
            element={
              <OnMainDomain>
                <RegisterPage />
              </OnMainDomain>
            }
          />
          <Route
            path="/forgot"
            element={
              <OnMainDomain>
                <ForgotPasswordPage />
              </OnMainDomain>
            }
          />
          {/* Public reset screen reached from the emailed link (M02 / RF05, T-110).
          HANDOFF(@fabian): minimal shell route for the auth reset page (the page
          itself lives in features/auth). Cross-review this single line. */}
          <Route
            path="/reset-password"
            element={
              <OnMainDomain>
                <ResetPasswordPage />
              </OnMainDomain>
            }
          />
          {/* run-final M5: enlace de confirmación del correo de la cuenta. */}
          <Route
            path="/verificar-correo"
            element={
              <OnMainDomain>
                <VerifyEmailPage />
              </OnMainDomain>
            }
          />
          {/* Enlace del correo de invitación a un equipo ({WEB_BASE_URL}/invitacion#token=…):
          pública, la persona invitada aún no tiene cuenta. */}
          <Route
            path="/invitacion"
            element={
              <OnMainDomain>
                <AcceptInvitationPage />
              </OnMainDomain>
            }
          />
          {/* Legal (Ley 1581): términos, política de datos, cookies y alcance de la
            plataforma, públicos y versionados — `/legal/:slug/:version` muestra
            exactamente la versión que alguien aceptó. */}
          <Route path="/legal" element={<LegalIndexPage />} />
          <Route path="/legal/:slug" element={<LegalDocumentPage />} />
          <Route path="/legal/:slug/:version" element={<LegalDocumentPage />} />
          {/* Public rich organization portal (§M14, T-026) — no auth, public fields
          only: real profile + placeholder sections wired per docs/TASKS.md. */}
          <Route path="/o/:slug" element={<OrgPublicPage />} />
          {/* Vista de ejemplo de cada plantilla con datos de demostración (noindex,
          sin API): desde aquí se va al registro con la plantilla elegida. */}
          <Route path="/plantillas/:id" element={<TemplateDemoPage />} />
          {/* Public animal detail within the org portal (§M14/M03, T-052) — public,
          AnimalSummary fields only (no clinical data). The "Solicitar adopción"
          button links to the /adopciones/solicitar flow, itself under RequireAuth. */}
          <Route path="/o/:slug/animales/:animalId" element={<PublicAnimalDetailPage />} />
          {/* QR de donaciones por organización (ADR-PAG-001 §QR, módulo
          `payments`): URL ESTABLE que resuelve la org pública y entra al flujo
          `/donaciones`. `/donar` solo tiene sentido en un subdominio real de
          organización; en el dominio principal lleva a `/donaciones`. */}
          <Route path="/o/:slug/donar" element={<OrgDonateRedirectPage />} />
          {/* QR FIJO por organización: la etiqueta impresa no cambia; la org
          elige desde su panel si lleva a su perfil, a donar, a una campaña o a
          apadrinar un animal. La API valida el destino en cada escaneo. */}
          <Route path="/q/:code" element={<OrgQrRedirectPage />} />
          {/* Café de AdoptaFácil: el QR impreso en la bolsa (`/c/:code`, no cambia
          entre lotes) y el regreso desde Mercado Pago con el estado del pedido.
          `/c/<uuid>` es el enlace viejo de la comunidad y `/p/<uuid>` el nuevo:
          ver short-links.tsx (un dueño por prefijo). */}
          <Route
            path="/c/:code"
            element={<CoffeeOrLegacyShareLink coffee={<PublicCoffeePage />} />}
          />
          <Route path="/p/:id" element={<SharedPostLink />} />
          <Route path="/cafe" element={<CoffeeShopPage />} />
          <Route path="/cafe/pedido/:reference" element={<CoffeeOrderPage />} />
          <Route
            path="/donar"
            element={
              portalSubdomain.status === 'ready' ? (
                <OrgDonateRedirectPage slugOverride={portalSubdomain.slug} />
              ) : (
                <Navigate replace to="/donaciones" />
              )
            }
          />
          {/* Public certificate VERIFICATION, REAL (§M05/RF14, F-3) — no session,
          queries `GET /public/donations/certificates/:code`. */}
          {/* M13 · firma por enlace de correo (contador / revisor fiscal, sin sesión). */}
          <Route path="/firmar" element={<SignatureRequestPage />} />
          {/* Contabilidad compartida con el revisor fiscal / contador (sin sesión). */}
          <Route path="/contabilidad-compartida" element={<AccountingSharePage />} />
          <Route path="/verificar" element={<CertificateVerificationPage />} />
          <Route path="/verificar/:code" element={<CertificateVerificationPage />} />
          {/* Public campaigns portal (§M14/M06, T-055) — no auth, active campaigns from
          /public/campaigns + public detail by id. The AUTHENTICATED org management
          screen lives at /organizacion/campanas below (S2-01), a separate surface. */}
          <Route path="/campanas" element={<PublicCampaignsPage />} />
          <Route path="/campanas/:id" element={<PublicCampaignDetailPage />} />
          {/* Public resource bank (M09, F-6) — no auth, needs still accepting help
          from /public/resources/needs + public detail by id. Offering itself
          requires auth (see /ofrecer below, RequireAuth); the AUTHENTICATED
          org management screen lives at /organizacion/recursos below. */}
          <Route path="/recursos" element={<PublicResourcesPage />} />
          <Route path="/recursos/:id" element={<PublicResourceDetailPage />} />
          {/* Public marketplace (M10, F-7) — no auth, active products from
          /public/marketplace/products. Contact happens via WhatsApp, off-platform
          (no cart/checkout). The AUTHENTICATED org management screen lives at
          /organizacion/marketplace below. */}
          <Route path="/marketplace" element={<PublicMarketplacePage />} />
          <Route path="/marketplace/:id" element={<PublicProductDetailPage />} />
          {/* Comunidad · directorio PÚBLICO de servicios del ecosistema (sin
          sesión): solo perfiles aprobados por la plataforma. Gestión propia en
          /mi-negocio y ficha privada en /mis-mascotas, abajo (RequireAuth). */}
          {/* Comunidad · publicación PÚBLICA que su autora marcó como compartible
          (sin sesión): destino de los enlaces compartidos en redes (`/p/:id`). */}
          <Route path="/comunidad/publicacion/:id" element={<PublicPostPage />} />
          <Route path="/servicios" element={<ServicesDirectoryPage />} />
          {/* Negocios aliados: la única puerta para un negocio (público). El viejo
          pre-registro sin cuenta se retiró; su URL lleva aquí. Estático: gana a
          /servicios/:id. */}
          <Route path="/negocios-aliados" element={<BusinessAlliesPage />} />
          <Route
            path="/servicios/prerregistro"
            element={<Navigate to="/negocios-aliados" replace />}
          />
          <Route path="/servicios/:id" element={<ServiceDetailPage />} />
          {/* Voluntariados PÚBLICOS (PR #43, M08 RF18): jornadas activas de todas
          las organizaciones, sin sesión. Inscribirse lleva a /voluntariado. */}
          <Route path="/voluntariados" element={<PublicVolunteeringPage />} />
          {/* Perdidos y encontrados · PÚBLICO (sin sesión): avisos activos sin
          teléfono. Publicar (/perdidos/publicar) y /mis-avisos van abajo, bajo
          RequireAuth; la ruta estática gana sobre `:id`. */}
          <Route path="/perdidos" element={<LostFoundPage />} />
          <Route path="/perdidos/:id" element={<LostFoundDetailPage />} />
          {/* Public reputation indicators for ONE organization (M12, RF23, S-7) —
          no auth required to read; an authenticated visitor sees a "leave a
          review" form here instead of on a separate route. */}
          <Route path="/organizaciones/:slug/resenas" element={<OrganizationReputationPage />} />
          {/* M05 · donación (§M05, requisito FINAL del cliente: donar NUNCA exige
          cuenta ni login — checkout de invitado). Movida FUERA de <RequireAuth>/<AppLayout> (antes vivía
          bajo el gate de sesión padre — ver el SEAM que dejó esta nota en la
          sección protegida de abajo). `POST /donations` usa
          `OptionalJwtAuthGuard`: si llega un bearer token válido la donación
          se vincula a esa cuenta (misma UX de siempre para un donante
          autenticado); sin token, sigue como donación de invitado. La propia
          página arma su chrome público (mismo patrón que `/campanas`) y lee
          `useSession()` directamente para decidir si prellena la identidad
          del donante o pide nombre+correo. */}
          <Route path="/donaciones" element={<DonatePage />} />
          {/* Comprobante de INVITADO vía "magic link" (requisito FINAL del cliente:
          tampoco obligar a registrarse para volver a consultar una donación).
          Pública, fuera de <RequireAuth> — el token de la query string ES la
          credencial (`GET /public/donations/access/:token`, sin auth). Mismo
          SEAM que `/donaciones` y `/verificar/:code` arriba. */}
          <Route path="/donaciones/comprobante" element={<DonationAccessPage />} />
          {/* Regreso desde el checkout de una pasarela. Solo informa que el pago se
          está confirmando; la aprobación llega por la confirmación firmada. */}
          <Route path="/donaciones/resultado" element={<DonationResultPage />} />
          {/* Regreso de Mercado Pago tras pagar un mes de apadrinamiento (mismo
          criterio: el mes se confirma solo con el aviso firmado). */}
          <Route path="/apadrinar/resultado" element={<SponsorshipResultPage />} />
          {/* Pago en línea de un cobro de guardería o custodia. Públicas, sin
          sesión: el enlace que comparte la organización es la credencial. El
          pago se confirma solo con el aviso firmado de Mercado Pago. */}
          <Route path="/pagar/guarderia/resultado" element={<CustodyPayResultPage />} />
          <Route path="/pagar/guarderia/:token" element={<CustodyPayPage />} />
          {/* Baja voluntaria de correos masivos (Ley 1581) — pública, sin sesión:
          el enlace firmado del correo ES la credencial. */}
          <Route path="/correo/baja" element={<EmailUnsubscribePage />} />
          {/* T-OrdersAPI (2026-09-30): the `/donaciones/gracias` and
          `/apadrinar/gracias` redirect-landing routes were RETIRED along with
          Checkout Pro — Checkout API/Orders embeds the card form on our own
          site (no external redirect, so no return URL to resolve). Both
          `DonationThanksPage`/`SponsorshipThanksPage` and the public status
          fetch helpers they used are DELETED (unreachable otherwise); the
          equivalent "thank you" state is shown IN-PAGE (`DonatePage`); a
          gateway's return lands on `/donaciones/resultado` above. */}

          {/* Protected — guard first, then the shell layout */}
          <Route element={<RequireAuth />}>
            {/* Si falta aceptar la versión vigente de un documento obligatorio, la
              compuerta lo pide antes de dejar usar la cuenta. */}
            <Route element={<LegalAcceptanceGate />}>
              <Route element={<AppLayout />}>
                {/* F-LANDING-01: "/" now belongs to the public general portal, so the
              authenticated shell's home moved to /inicio (nav entry updated to
              match). Not an index route anymore — there is no bare protected "". */}
                <Route path="inicio" element={<HomePage />} />
                {/* T-Google-SignIn: "Completa tu perfil" — reached when donar/
              apadrinar, solicitar adopción o inscribirse a voluntariado
              responde 422 INCOMPLETE_PROFILE. Cualquier autenticado (no
              gated por rol; el gate real vive en los 3 endpoints backend). */}
                <Route path="perfil/completar" element={<CompleteProfilePage />} />
                <Route path="mis-autorizaciones" element={<MyAuthorizationsPage />} />
                {/* "Mis donaciones": historial del usuario, DENTRO del shell (conserva el
              menú). `/donaciones` es pública y arma su propio chrome sin menú. */}
                <Route path="mis-donaciones" element={<MyDonationsPage />} />
                {/* M13 · "Uso de mis datos en reportes": cada persona gestiona SOLO sus
              consentimientos (el sujeto sale del JWT); cualquier autenticado. */}
                <Route path="uso-de-mis-datos" element={<ThirdPartyConsentsPage />} />
                {/* M04 · adopciones (T-028a): tablero de evaluación (org) + solicitud (persona).
              F1-02: el tablero de evaluación solo tenía el gate del ITEM de nav (#86) —
              tecleando la URL directo, cualquier autenticado entraba a la vista de gestión.
              `ADOPTIONS_MANAGEMENT_ROLES` está calcada de `EVAL_ROLES` en
              `adoptions.controller.ts` (`GET /adoptions`); reutilizada, no redefinida.
              "Solicitar adopción" es de PERSONA (`POST /adoptions` sin `@Roles`, cualquier
              autenticado) — se queda solo con `RequireAuth`, sin role-guard. */}
                <Route
                  path="adopciones"
                  element={
                    <RequireRoles roles={ADOPTIONS_MANAGEMENT_ROLES}>
                      <AdoptionsKanbanPage />
                    </RequireRoles>
                  }
                />
                <Route path="adopciones/solicitar" element={<AdoptionRequestPage />} />
                {/* T-028b (nuevo requerimiento): detalle del contrato — SIN
              <RequireRoles>, a diferencia de "/adopciones": la visitan tanto
              la organización (gestiona) como el adoptante (firma su parte);
              la página misma decide qué mostrar según el rol/identidad —
              RolesGuard en la API sigue siendo la autoridad real. */}
                <Route path="adopciones/contratos/:id" element={<AdoptionContractPage />} />
                {/* F1-01: "Mis solicitudes" de la Persona — GET /adoptions/mine no tiene
              gate de rol (igual que /donaciones), así que esta ruta tampoco lleva
              <RequireRoles>; el nav item ya la oculta a cuentas de organización
              (`personaOnly`, nav-items.ts) y la propia página muestra "Mis
              solicitudes" vacío/con error si algo raro llegara a pasar por URL. */}
                <Route path="mis-solicitudes" element={<MyAdoptionRequestsPage />} />
                {/* T-028c: "Mis seguimientos" del adoptante — GET /adoptions/followups/mine
              autoriza por identidad (sin @Roles), igual que "Mis solicitudes". */}
                <Route path="mis-seguimientos" element={<MyFollowUpsPage />} />
                {/* Ajuste 6: el adoptante confirma la entrega (QR/código) y ve la
              ficha de sus animales; autorizan por identidad en la API, sin @Roles. */}
                <Route path="mis-adopciones/entrega/:id" element={<DeliveryConfirmPage />} />
                <Route path="mis-animales" element={<MyAnimalsPage />} />
                {/* M03 · animales + expediente clínico + recordatorios (T-031, wires
              T-104/T-105/T-106). Cada ruta exige los MISMOS @Roles que su endpoint
              (deny-by-default). El panel clínico es EMBEBIBLE por animalId → vive
              en el detalle /animales/:animalId, no como ruta top-level. */}
                <Route
                  path="animales"
                  element={
                    <RequireRoles roles={ANIMAL_VIEW_ROLES}>
                      <AnimalsPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="animales/:animalId"
                  element={
                    <RequireRoles roles={ANIMAL_VIEW_ROLES}>
                      <AnimalDetailPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="recordatorios"
                  element={
                    <RequireRoles roles={ANIMAL_VIEW_ROLES}>
                      <RemindersInboxPage />
                    </RequireRoles>
                  }
                />
                {/* M05 · donación (T-050/T-051, checkout de invitado): la ruta `/donaciones`
              vivía aquí, gateada por este <RequireAuth> padre — SEAM ya resuelto
              (requisito FINAL del cliente: donar nunca exige cuenta ni login). Movida
              fuera de <RequireAuth>/<AppLayout>, declarada arriba junto con las demás
              rutas públicas (justo después de "/organizaciones/:slug/resenas"). No se
              borra esta nota para que quien busque "donaciones" en la zona protegida
              encuentre el puntero. */}
                {/* F-DONACIONES-RECIBIDAS: la contraparte de gestión de org de "donaciones"
              arriba — GET /donations/received (MANAGE_ROLES: Owner/Administrador/
              Operador) ya existía en el backend sin página/ruta en el frontend (lo
              que TEST-SWEEP había notado). `DONATIONS_MANAGEMENT_ROLES` está calcada
              del `@Roles` de ese endpoint; mismo patrón exacto que F1-02 con
              "Adopciones" vs. "Mis solicitudes". */}
                <Route
                  path="donaciones-recibidas"
                  element={
                    <RequireRoles roles={DONATIONS_MANAGEMENT_ROLES}>
                      <ReceivedDonationsPage />
                    </RequireRoles>
                  }
                />
                {/* M07 · apadrinamiento P1 (RF17, S2-03). Mismo SEAM que donaciones: la
              org/animal objetivo llega por query param (animalId [+ animalName,
              organizationName]) desde el detalle público de un animal (§M14,
              fuera de alcance de S2-03); sin objetivo, "mis apadrinamientos". */}
                <Route path="apadrinar" element={<SponsorPage />} />
                {/* M08 (S-6, RF18/RF19) · "Mi voluntariado" — explorar oportunidades,
              inscribirse, registrar horas y descargar certificados. Mismo
              SEAM que apadrinamientos/donaciones: ningún endpoint de "mine"
              lleva `@Roles` (cualquier Persona autenticada), así que la ruta
              no lleva <RequireRoles>. */}
                <Route path="voluntariado" element={<MyVolunteeringPage />} />
                {/* "Mi trabajo": tareas, animales a cargo y cuidados de cada persona
              del equipo (`/team/me/*`, mismos roles que su controlador). */}
                <Route
                  path="mi-trabajo"
                  element={
                    <RequireRoles roles={TEAM_WORK_ROLES}>
                      <MyWorkPage />
                    </RequireRoles>
                  }
                />
                {/* M09 · ofrecer ayuda / mis ofertas (F-6). Mismo SEAM que
              donaciones/apadrinamientos: `POST /resources/offers` y
              `GET /resources/offers/mine` no llevan `@Roles` (cualquier
              autenticado), así que ninguna de las dos rutas lleva
              <RequireRoles>. El objetivo llega por query param
              (needId + needTitle + unit + organizationName) desde el
              detalle público de una necesidad (/recursos/:id). */}
                <Route path="ofrecer" element={<OfferResourcePage />} />
                <Route path="mis-ofertas" element={<MyResourceOffersPage />} />
                {/* Ofrecimiento abierto: cuando no hay una necesidad que calce, la
              persona deja lo que tiene (cualquier autenticado, sin @Roles). */}
                <Route path="tengo-para-donar" element={<OpenOfferPage />} />
                {/* M11 · comunidad (F-8). Ninguna de estas rutas lleva `@Roles` en el
              backend (`POST/GET /community/posts`, comentarios, likes son
              cualquier autenticado), así que ninguna lleva <RequireRoles> —
              mismo patrón que Donaciones/Banco de recursos. La moderación de
              PLATAFORMA vive aparte, más abajo. */}
                <Route path="comunidad" element={<CommunityFeedPage />} />
                <Route path="comunidad/:id" element={<PostDetailPage />} />
                <Route path="mis-publicaciones" element={<MyPostsPage />} />
                {/* Comunidad · sin `@Roles` en el backend: una Persona gestiona su
                propio tenant y, en una organización, el servidor exige
                Owner/Administrator (403 si no). La ficha de mascota es solo
                para cuentas de persona (lo aplica el servidor). */}
                <Route path="mi-negocio" element={<MyServicesPage />} />
                {/* Beneficios por adoptar (quien adoptó): códigos de un solo uso. */}
                <Route path="beneficios" element={<AdopterBenefitsPage />} />
                <Route path="mis-mascotas" element={<MyPetsPage />} />
                {/* Perdidos y encontrados · sin `@Roles` en el backend: una Persona
                publica en su tenant y, en una organización, el servidor exige
                Owner/Administrator/Operator (403 si no). */}
                <Route path="perdidos/publicar" element={<PublishLostFoundPage />} />
                <Route path="mis-avisos" element={<MyLostFoundPage />} />
                {/* M05/RF14 (F-3) · certificado de donación REAL, leído por donationId
              (nav-state) desde el recibo real de la donación. */}
                <Route path="certificado" element={<CertificateEmissionPage />} />
                {/* /campanas ahora es PÚBLICO (portal de campañas, T-055) — declarado
              arriba fuera de RequireAuth; ya no es un placeholder protegido. */}
                {/* T-065 (pre-demo): la ruta se mantiene registrada (no se borra, reversible
              post-30) pero ya NO muestra el placeholder ("se implementará en la Ola
              1...") — nada de "pendiente" visible en la demo. Redirige a inicio; el
              indicador REAL de transparencia (Nivel/%/Rendición) ya vive en la barra
              superior del shell en todas las pantallas. */}
                <Route path="transparencia" element={<Navigate to="/inicio" replace />} />
                {/* M01 · organization profile + formalization (my lines, before catch-all).
              T-062: gated to ORG_MEMBER_ROLES — a Persona has no org to manage;
              matches GET /org/profile and GET /org/formalization (any authenticated
              member, no @Roles — the backend scopes by tenant, not role). */}
                <Route
                  path="organizacion"
                  element={
                    <RequireRoles roles={ORG_MEMBER_ROLES}>
                      <OrgProfilePage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/formalizacion"
                  element={
                    <RequireRoles roles={ORG_MEMBER_ROLES}>
                      <OrgFormalizationPage />
                    </RequireRoles>
                  }
                />
                {/* M01 · gestión documental de la org (T-031, wires T-103, RF03). */}
                <Route
                  path="organizacion/documentos"
                  element={
                    <RequireRoles roles={ORG_DOCUMENTS_ROLES}>
                      <OrgDocumentsPage />
                    </RequireRoles>
                  }
                />
                {/* Anuncios urgentes (ajuste 13) · mismo gate que /org/announcements. */}
                <Route
                  path="organizacion/anuncios"
                  element={
                    <RequireRoles roles={ORG_PLAN_ROLES}>
                      <OrgAnnouncementsPage />
                    </RequireRoles>
                  }
                />
                {/* Equipo · mismo gate que GET /org/members y /org/invitations. */}
                <Route
                  path="organizacion/miembros"
                  element={
                    <RequireRoles roles={ORG_MEMBERS_ROLES}>
                      <OrgMembersPage />
                    </RequireRoles>
                  }
                />
                {/* Planes y suscripciones · mismo gate que GET /org/plan. */}
                <Route
                  path="organizacion/plan"
                  element={
                    <RequireRoles roles={ORG_PLAN_ROLES}>
                      <OrgPlanPage />
                    </RequireRoles>
                  }
                />
                {/* M13 (S-14) · el dashboard de donaciones/campañas ahora es una sección
              de "Inicio" (antes pantalla propia, casi duplicada); la ruta vieja
              redirige para no romper enlaces/favoritos. */}
                <Route
                  path="organizacion/dashboard-donaciones"
                  element={<Navigate to="/inicio" replace />}
                />
                {/* M01 · representante legal + firma electrónica (S-1, RF14 relacionado
              / RNF10). CRUCE DE DOMINIO (@sebastian, avisar a @fabian): único
              archivo tocado fuera de features/org/** en esta tarea — un
              <Route> más, mismo gate de roles que /organizacion/documentos
              (ORG_DOCUMENTS_ROLES, ya importado arriba). */}
                <Route
                  path="organizacion/representante-legal"
                  element={
                    <RequireRoles roles={ORG_DOCUMENTS_ROLES}>
                      <OrgLegalRepresentativePage />
                    </RequireRoles>
                  }
                />
                {/* M14 · portal personalization by tokens (T-027). Owner/Admin gate the
              EDIT action (backend PUT + PortalThemePage itself); T-062 gates
              VIEW/ENTRY here to ORG_MEMBER_ROLES, matching GET /portals/theme. */}
                <Route
                  path="organizacion/portal"
                  element={
                    <RequireRoles roles={ORG_MEMBER_ROLES}>
                      <PortalThemePage />
                    </RequireRoles>
                  }
                />
                {/* M06 · gestión de campañas de recaudación para la organización (RF15,
              S2-01). Reconecta el screen autenticado que T-065 dejó sin ruta;
              gated a CAMPAIGNS_VIEW_ROLES, calcado del @Roles real de
              CampaignsController (GET /campaigns). */}
                <Route
                  path="organizacion/campanas"
                  element={
                    <RequireRoles roles={CAMPAIGNS_VIEW_ROLES}>
                      <CampaignsPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/campanas/:id"
                  element={
                    <RequireRoles roles={CAMPAIGNS_VIEW_ROLES}>
                      <CampaignDetailPage />
                    </RequireRoles>
                  }
                />
                {/* M09 · gestión del banco de recursos de la organización (F-6).
              Gated a RESOURCE_VIEW_ROLES, calcado del @Roles real de
              `ResourceNeedsController` (GET /resources/needs). */}
                <Route
                  path="organizacion/recursos"
                  element={
                    <RequireRoles roles={RESOURCE_VIEW_ROLES}>
                      <ResourcesPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/recursos/ofrecimientos"
                  element={
                    <RequireRoles roles={RESOURCE_MANAGE_ROLES}>
                      <OpenOffersBoardPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/recursos/:id"
                  element={
                    <RequireRoles roles={RESOURCE_VIEW_ROLES}>
                      <ResourceNeedDetailPage />
                    </RequireRoles>
                  }
                />
                {/* M10 · gestión del marketplace de la organización (F-7). Gated a
              MARKETPLACE_VIEW_ROLES, calcado del @Roles real de
              `MarketplaceProductsController` (GET /marketplace/products). */}
                <Route
                  path="organizacion/marketplace"
                  element={
                    <RequireRoles roles={MARKETPLACE_VIEW_ROLES}>
                      <MarketplacePage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/marketplace/:id"
                  element={
                    <RequireRoles roles={MARKETPLACE_VIEW_ROLES}>
                      <ProductDetailPage />
                    </RequireRoles>
                  }
                />
                {/* Custodia y guardería: cuenta, contratos, plantillas y reportes
              de animales. La API vuelve a exigir el rol en cada acción. */}
                <Route
                  path="organizacion/custodia"
                  element={
                    <RequireRoles roles={CUSTODY_VIEW_ROLES}>
                      <OrgCustodyPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="reportes-animales"
                  element={
                    <RequireRoles roles={CUSTODY_VIEW_ROLES}>
                      <AnimalReportsPage />
                    </RequireRoles>
                  }
                />
                {/* RF14 · libro público de la organización (registrar/anular solo
              Owner/Administrator; la API vuelve a exigirlo). */}
                <Route
                  path="organizacion/libro-publico"
                  element={
                    <RequireRoles roles={ORG_LEDGER_ROLES}>
                      <OrgLedgerPage />
                    </RequireRoles>
                  }
                />
                {/* Fix (M12/S7-b) · lo que el Owner/Administrator necesita para poder
              usar "marcar como spam": ver las reseñas públicas de su propia
              organización primero (antes no había ningún lugar en la UI desde
              donde encontrarlas). Gated a ORG_REVIEWS_ROLES, calcado del
              @Roles real de `GET /reviews/org`. */}
                <Route
                  path="organizacion/resenas"
                  element={
                    <RequireRoles roles={ORG_REVIEWS_ROLES}>
                      <OrgReviewsPage />
                    </RequireRoles>
                  }
                />
                {/* M07 · apadrinamientos RECIBIDOS por la organización (RF17, S2-03).
              Gated a SPONSORSHIP_VIEW_ROLES, calcado del @Roles real de
              SponsorshipsController (GET /sponsorships) — ver nota en nav-items.ts. */}
                <Route
                  path="organizacion/apadrinamientos"
                  element={
                    <RequireRoles roles={SPONSORSHIP_VIEW_ROLES}>
                      <SponsorshipsPage />
                    </RequireRoles>
                  }
                />
                {/* M01 · revisión documental cross-tenant (T-031, wires T-103, RF03).
              Audiencia de PLATAFORMA — denegada a roles de organización. */}
                <Route
                  path="plataforma/documentos"
                  element={
                    <RequireRoles roles={PLATFORM_DOCUMENTS_ROLES}>
                      <PlatformDocumentsReviewPage />
                    </RequireRoles>
                  }
                />
                {/* M01, S-3 · organizaciones posiblemente duplicadas (nombre similar),
              ruta hermana de la revisión de documentos. Audiencia de PLATAFORMA
              — denegada a roles de organización. */}
                {/* R2-1 · aprobación de organizaciones: solo las aprobadas son
              públicas. Audiencia de PLATAFORMA. */}
                <Route
                  path="plataforma/organizaciones"
                  element={
                    <RequireRoles roles={PLATFORM_DUPLICATES_ROLES}>
                      <PlatformOrganizationsReviewPage />
                    </RequireRoles>
                  }
                />
                {/* Planes de organizaciones: asignar, extender o cancelar a mano
              (PUT /platform/organizations/:id/plan). Audiencia de PLATAFORMA. */}
                <Route
                  path="plataforma/planes"
                  element={
                    <RequireRoles roles={PLATFORM_PLANS_ROLES}>
                      <PlatformPlansPage />
                    </RequireRoles>
                  }
                />
                {/* Café de AdoptaFácil (presentaciones, lotes, pedidos, aportes).
              Audiencia de PLATAFORMA. */}
                <Route
                  path="plataforma/cafe"
                  element={
                    <RequireRoles roles={PLATFORM_COFFEE_ROLES}>
                      <PlatformCoffeePage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="plataforma/organizaciones-duplicadas"
                  element={
                    <RequireRoles roles={PLATFORM_DUPLICATES_ROLES}>
                      <PlatformDuplicatesReviewPage />
                    </RequireRoles>
                  }
                />
                {/* M11 · moderación básica de comunidad, cross-tenant (F-8).
              Audiencia de PLATAFORMA — denegada a roles de organización. */}
                <Route
                  path="plataforma/comunidad"
                  element={
                    <RequireRoles roles={COMMUNITY_MODERATION_ROLES}>
                      <CommunityModerationPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="plataforma/perdidos"
                  element={
                    <RequireRoles roles={COMMUNITY_MODERATION_ROLES}>
                      <LostFoundModerationPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="plataforma/servicios"
                  element={
                    <RequireRoles roles={COMMUNITY_MODERATION_ROLES}>
                      <ServicesModerationPage />
                    </RequireRoles>
                  }
                />
                {/* M08 (S-6, RF18/RF19) · voluntariado + servicio social estudiantil —
              esta era una entrada Fase-12 "ComingSoon" (sin backend); ahora
              real, gated a VOLUNTEERING_VIEW_ROLES (copiado VERBATIM del
              controller). `org-volunteering-page.tsx` (features/org) queda sin
              referenciar — fuera del alcance de archivos de S-6 tocar/eliminar
              ese módulo ajeno; señalado en el reporte de cierre. */}
                <Route
                  path="organizacion/voluntariado"
                  element={
                    <RequireRoles roles={VOLUNTEERING_VIEW_ROLES}>
                      <VolunteerOpportunitiesPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/voluntariado/:id"
                  element={
                    <RequireRoles roles={VOLUNTEERING_VIEW_ROLES}>
                      <VolunteerOpportunityDetailPage />
                    </RequireRoles>
                  }
                />
                {/* Fase 12 (REFACTOR-VISUAL v2) · módulos aún no construidos —
              "ComingSoon", sin backend detrás. Gated a ORG_MEMBER_ROLES como
              "Mi organización"/"Formalización": una Persona no tiene org que
              gestionar. */}
                <Route
                  path="organizacion/transparencia-nacional"
                  element={
                    <RequireRoles roles={ORG_MEMBER_ROLES}>
                      <NationalTransparencyPage />
                    </RequireRoles>
                  }
                />
                {/* M13 · reportes sellados de donaciones y servicio social. Mismo
              gate que Documentos (Owner/Administrator/ReadOnlyAuditor); el
              backend vuelve a exigir roles en cada ruta. La antigua entrada
              "Reporte exógeno" (ComingSoon) redirige aquí. */}
                <Route
                  path="organizacion/reportes"
                  element={
                    <RequireRoles roles={ORG_DOCUMENTS_ROLES}>
                      <OrgReportsPage />
                    </RequireRoles>
                  }
                />
                {/* Contabilidad: libro auxiliar, conciliación con Mercado Pago,
                cierre y firma del revisor. Mismos roles que GET /org/accounting. */}
                <Route
                  path="organizacion/contabilidad"
                  element={
                    <RequireRoles roles={ORG_DOCUMENTS_ROLES}>
                      <OrgAccountingPage />
                    </RequireRoles>
                  }
                />
                {/* M13 · firmantes de la organización (contador, revisor fiscal) y
                bandeja de quien firma. El servidor vuelve a exigir roles: el
                Owner gestiona; Owner y los auditores vinculados firman. */}
                <Route
                  path="organizacion/firmantes"
                  element={
                    <RequireRoles roles={ORG_SIGNERS_ROLES}>
                      <OrgSignersPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/documentos-por-firmar"
                  element={
                    <RequireRoles roles={ORG_SIGNING_ROLES}>
                      <OrgSigningInboxPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="organizacion/reporte-exogeno"
                  element={<Navigate to="/organizacion/reportes" replace />}
                />
                {/* M12 (S-7, RF23) · moderación de reseñas, cross-tenant. Audiencia
              de PLATAFORMA — ruta hermana de /plataforma/documentos y
              /plataforma/organizaciones-duplicadas (misma zona ya existente,
              no una nueva). */}
                <Route
                  path="plataforma/resenas"
                  element={
                    <RequireRoles roles={PLATFORM_REVIEWS_ROLES}>
                      <PlatformReviewsReviewPage />
                    </RequireRoles>
                  }
                />
                {/* M12 (S-7, RF23) · "Mis reseñas" de la Persona — GET /reviews/mine
              no tiene gate de rol, así que esta ruta tampoco lleva
              <RequireRoles>, mismo criterio que "Mi voluntariado". */}
                <Route path="resenas" element={<MyReviewsPage />} />
                {/* M13 (S-8, RF24) · dashboards por audiencia de PLATAFORMA — la
              audiencia Organización ya vive en /organizacion/* (S2-08). */}
                <Route
                  path="plataforma/dashboard"
                  element={
                    <RequireRoles roles={PLATFORM_ADMIN_DASHBOARD_ROLES}>
                      <PlatformAdminDashboardPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="plataforma/dashboard/financiero"
                  element={
                    <RequireRoles roles={PLATFORM_SUPER_ADMIN_DASHBOARD_ROLES}>
                      <PlatformSuperAdminDashboardPage />
                    </RequireRoles>
                  }
                />
                {/* M01/T-030 · S-15 (pedido del cliente): fotos del banner del
              portal general — mismo gate que el resto de /plataforma/*. */}
                <Route
                  path="plataforma/banner"
                  element={
                    <RequireRoles roles={PLATFORM_DOCUMENTS_ROLES}>
                      <PlatformBannerPage />
                    </RequireRoles>
                  }
                />
                {/* F19 · espacio de trabajo del equipo de plataforma. */}
                <Route
                  path="plataforma/equipo"
                  element={
                    <RequireRoles roles={PLATFORM_TEAM_ROLES}>
                      <PlatformTeamPage />
                    </RequireRoles>
                  }
                />
                {/* Correos: plantillas editables por el superadmin — mismo gate
                que el resto de /plataforma/*. */}
                <Route
                  path="plataforma/correos"
                  element={
                    <RequireRoles roles={PLATFORM_DOCUMENTS_ROLES}>
                      <PlatformEmailTemplatesPage />
                    </RequireRoles>
                  }
                />
                <Route
                  path="plataforma/correos/:event"
                  element={
                    <RequireRoles roles={PLATFORM_DOCUMENTS_ROLES}>
                      <PlatformEmailTemplateEditorPage />
                    </RequireRoles>
                  }
                />
              </Route>
            </Route>
          </Route>
          {/* 404 de toda la app (con o sin sesión): ver NotFoundRoute. */}
          <Route path="*" element={<NotFoundRoute />} />
        </Routes>
      </Suspense>
    </FeatureRouteGate>
  );
}
