import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { AuditModule } from './core/audit/audit.module';
import { BotsModule } from './core/bots/bots.module';
import { CspReportModule } from './core/http/csp-report.module';
import { AuthModule } from './core/auth/auth.module';
import { PublicCacheModule } from './core/cache/public-cache.module';
import { RateLimitModule } from './core/rate-limit/rate-limit.module';
import { ObservabilityModule } from './core/observability/observability.module';
import { FeaturesModule } from './core/features/features.module';
import { PlansModule } from './core/plans/plans.module';
import { FormalizationGateModule } from './core/formalization';
import { IdentityModule } from './core/identity/identity.module';
import { EmailTemplatesModule } from './core/notifications/email-templates.module';
import { LegalModule } from './core/legal/legal.module';
import { NotificationModule } from './core/notifications/notification.module';
import { PaymentModule } from './core/payments/payment.module';
import { RbacModule } from './core/rbac/rbac.module';
import { StorageModule } from './core/storage/storage.module';
import { TenantModule } from './core/tenant/tenant.module';
import { HealthModule } from './health/health.module';
import { AdoptionsModule } from './modules/adoptions/adoptions.module';
import { AnimalsModule } from './modules/animals/animals.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { SeoModule } from './modules/seo/seo.module';
import { CommunityModule } from './modules/community/community.module';
import { LostFoundModule } from './modules/lost-found/lost-found.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { ConsentsModule } from './modules/consents/consents.module';
import { PrivacyModule } from './modules/privacy/privacy.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AccountingModule } from './modules/accounting/accounting.module';
import { OrgExportsModule } from './modules/org-exports/org-exports.module';
import { DonationsModule } from './modules/donations/donations.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { CoffeeModule } from './modules/coffee/coffee.module';
import { OrgGovernanceModule } from './modules/org/governance/org-governance.module';
import { OrgModule } from './modules/org/org.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PlatformWorkspaceModule } from './modules/platform-workspace/platform-workspace.module';
import { PortalsModule } from './modules/portals/portals.module';
import { ReputationModule } from './modules/reputation/reputation.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { CustodyModule } from './modules/custody/custody.module';
import { ResourcesModule } from './modules/resources/resources.module';
import { SponsorshipsModule } from './modules/sponsorships/sponsorships.module';
import { VolunteeringModule } from './modules/volunteering/volunteering.module';
import { TeamModule } from './modules/team/team.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queues/queue.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
      // The single .env lives at the repo root; also allow a package-local one.
      envFilePath: [join(process.cwd(), '.env'), join(process.cwd(), '..', '..', '.env')],
    }),
    // AuthModule registers the global JwtModule, so it is imported before
    // TenantModule whose middleware verifies the access token to resolve the
    // tenant. TenantModule is in turn before PrismaModule so its global
    // TenantContextService is available for PrismaService injection.
    AuthModule,
    AuditModule,
    RbacModule,
    TenantModule,
    PrismaModule,
    RedisModule,
    // Plan de escala (B5): caché de lecturas públicas anónimas (@PublicCache).
    PublicCacheModule,
    // Plan de escala (B6): límites por IP en lecturas públicas y por refugio en escrituras.
    RateLimitModule,
    // Plan de escala (B9): GET /metrics (Prometheus, con token).
    ObservabilityModule,
    QueueModule,
    NotificationModule,
    // Superadmin-editable email templates + public bulk-email opt-out.
    EmailTemplatesModule,
    // Shared infra ports (T-107): single StoragePort provider, global.
    StorageModule,
    // Shared PaymentPort provider (T-052): binds the fake adapter, global.
    PaymentModule,
    // Shared IdentityPort provider (T-Google-SignIn): binds the fake Google
    // Sign-In verifier by default, global.
    IdentityModule,
    // Aceptación versionada de términos y política de datos (Ley 1581), global.
    LegalModule,
    HealthModule,
    // Module feature flags (Ola 1, R1-1): global guard that answers 404 for
    // switched-off modules + `GET /public/config/features` for the web.
    FeaturesModule,
    // Plan SEO (P0): rate limit for every anonymous /public/* route, with a
    // separate budget for search crawlers verified by reverse + forward DNS.
    BotsModule,
    // Receives Content-Security-Policy violation reports (deploy/Caddyfile).
    CspReportModule,
    PlansModule,
    FormalizationGateModule,
    // Feature modules (registered last; core modules above are unchanged).
    OrgModule,
    // Ola 1 · organization review status/suspension + member invitations.
    OrgGovernanceModule,
    // M14 · portal personalization by tokens + public theme read (T-027).
    PortalsModule,
    // M03 · animal record (expediente, RF07 / T-104).
    AnimalsModule,
    // M04 · adoption request + evaluation kanban (T-028a).
    AdoptionsModule,
    // M05 · donations (P1: amount + receipt, T-050; cobro directo, 0 %).
    DonationsModule,
    // M06 · fundraising campaigns (RF15 / T-053).
    CampaignsModule,
    SeoModule,
    // M07 · recurring sponsorships base (RF17 / T-056, no payment yet).
    SponsorshipsModule,
    // M15 · pagos: conexión OAuth de la cuenta de Mercado Pago de cada
    // organización (ADR-PAG-003). Cobro directo: sin custodia.
    PaymentsModule,
    // M09 · banco de recursos: necesidades, ofertas y entregas (Ola 3, F-6).
    ResourcesModule,
    // M10 · marketplace simplificado: catálogo por organización (Ola 3, F-7).
    MarketplaceModule,
    CoffeeModule,
    // M11 · comunidad: publicaciones, comentarios, likes y moderación (Ola 3, F-8).
    CommunityModule,
    LostFoundModule,
    // M08 · voluntariado + servicio social estudiantil (RF18/RF19, Ola 3, S-6).
    VolunteeringModule,
    TeamModule,
    // M12 · reputación: reseñas, calificación e indicadores públicos (RF23, S-7).
    ReputationModule,
    LedgerModule,
    // Documentación, ingreso, custodia y guardería de animales.
    CustodyModule,
    // M13 · dashboards por audiencia — PlatformAdmin/PlatformSuperAdmin (RF24, S-8).
    DashboardsModule,
    // M13 · reportes sellados de donaciones y servicio social (firmas por estatutos).
    ReportsModule,
    // Contabilidad de donaciones por detrás: libro auxiliar, conciliación con
    // Mercado Pago, cierre de mes y paquete para el contador / revisor fiscal.
    AccountingModule,
    OrgExportsModule,
    ConsentsModule,
    PrivacyModule,
    // F19 · espacio de trabajo del equipo de plataforma (tareas, doble aprobación, bitácora).
    PlatformWorkspaceModule,
  ],
})
export class AppModule {}
