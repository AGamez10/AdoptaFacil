-- Auditoría run-5 H4: quien entró a una organización por invitación ANTES de
-- 20261203020000_email_verification quedó con email_verified_at vacío, aunque
-- abrió el enlace que llegó a su correo (eso ya prueba el buzón: desde esa
-- migración la aceptación lo marca). Sin esto, ese miembro (por ejemplo un
-- Operator) al vincular Google o recuperar la contraseña disparaba el reinicio
-- de V3/H1 y desconectaba el Mercado Pago de su organización. Se marca con la
-- fecha en que aceptó.
UPDATE "auth_credentials" AS c
   SET "email_verified_at" = i."accepted_at"
  FROM "organization_invitations" AS i
 WHERE i."accepted_user_id" = c."user_id"
   AND i."accepted_at" IS NOT NULL
   AND c."email_verified_at" IS NULL;
