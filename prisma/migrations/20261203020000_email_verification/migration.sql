-- Auditoría run-final M5: los anuncios masivos de una organización llegaban a
-- correos que nadie demostró controlar (registro con cualquier correo, y el
-- `payer.email` que teclea un donante invitado). Ahora:
--
-- * auth_credentials.email_verified_at: cuándo el dueño demostró controlar el
--   buzón (enlace de verificación, recuperación de contraseña o Google con
--   email_verified). Las cuentas de Google ya lo demostraron al vincularse.
-- * email_verification_tokens: enlaces de un solo uso (hash, nunca en claro),
--   igual que password_reset_tokens.
-- * org_announcement_contacts: la ÚNICA fuente de destinatarios de un anuncio:
--   cuentas con correo verificado y relación con la organización. Nunca el
--   correo tecleado de un invitado.

ALTER TABLE "auth_credentials" ADD COLUMN "email_verified_at" TIMESTAMP(3);
UPDATE "auth_credentials" SET "email_verified_at" = CURRENT_TIMESTAMP WHERE "google_sub" IS NOT NULL;

CREATE TABLE "email_verification_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "used_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "email_verification_tokens_token_hash_key" ON "email_verification_tokens"("token_hash");
CREATE INDEX "email_verification_tokens_user_id_idx" ON "email_verification_tokens"("user_id");
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
GRANT SELECT, INSERT, UPDATE ON "email_verification_tokens" TO adoptafacil_app;

CREATE OR REPLACE FUNCTION org_announcement_contacts(p_organization_id UUID)
  RETURNS TABLE(audience TEXT, user_id UUID, email TEXT, name TEXT)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH related AS (
    SELECT 'donors'::text AS audience, d.donor_user_id AS uid
      FROM "donations" d
     WHERE d.organization_id = p_organization_id
       AND d.status = 'approved'
       AND d.donor_user_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "donation_reversals" r WHERE r.donation_id = d.id)
    UNION
    SELECT 'adopters', ar.applicant_user_id
      FROM "adoption_requests" ar
     WHERE ar.organization_id = p_organization_id
    UNION
    SELECT 'volunteers', ve.volunteer_user_id
      FROM "volunteer_enrollments" ve
     WHERE ve.organization_id = p_organization_id
       AND ve.status <> 'rejected'
  )
  SELECT rel.audience, u.id, u.email, u.display_name
    FROM related rel
    JOIN "users" u ON u.id = rel.uid
    JOIN "auth_credentials" c ON c.user_id = u.id
   WHERE c.email_verified_at IS NOT NULL
     AND c.email = u.email
     AND p_organization_id = NULLIF(current_setting('app.current_org_id', true), '')::uuid;
$$;
REVOKE ALL ON FUNCTION org_announcement_contacts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION org_announcement_contacts(UUID) TO adoptafacil_app;
