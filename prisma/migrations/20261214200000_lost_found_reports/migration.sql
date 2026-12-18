-- Perdidos y encontrados: avisos públicos de animales perdidos o encontrados
-- (temporada de pólvora, sismos). Detrás de FEATURE_LOST_FOUND.
-- Ver docs/perdidos-y-encontrados.md.

-- CreateTable
CREATE TABLE "lost_found_reports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "publisher_type" TEXT NOT NULL,
    "publisher_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "species" TEXT NOT NULL,
    "pet_name" TEXT,
    "description" TEXT NOT NULL,
    "private_detail" TEXT,
    "department" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "neighborhood" TEXT NOT NULL,
    "happened_on" DATE NOT NULL,
    "photo_refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "contact_name" TEXT NOT NULL,
    "contact_phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "flag_count" INTEGER NOT NULL DEFAULT 0,
    "moderation_reason" TEXT,
    "moderated_by_user_id" UUID,
    "moderated_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lost_found_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lost_found_report_flags" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "reporter_user_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lost_found_report_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lost_found_reports_organization_id_idx" ON "lost_found_reports"("organization_id");

-- CreateIndex
CREATE INDEX "lost_found_reports_status_kind_expires_at_idx" ON "lost_found_reports"("status", "kind", "expires_at");

-- CreateIndex
CREATE INDEX "lost_found_report_flags_organization_id_idx" ON "lost_found_report_flags"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "lost_found_report_flags_report_id_reporter_user_id_key" ON "lost_found_report_flags"("report_id", "reporter_user_id");

-- AddForeignKey
ALTER TABLE "lost_found_reports" ADD CONSTRAINT "lost_found_reports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_report_flags" ADD CONSTRAINT "lost_found_report_flags_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_report_flags" ADD CONSTRAINT "lost_found_report_flags_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "lost_found_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Reglas de dominio en la base (no solo en la app).
ALTER TABLE "lost_found_reports"
  ADD CONSTRAINT "lost_found_reports_kind_check" CHECK ("kind" IN ('lost', 'found')),
  ADD CONSTRAINT "lost_found_reports_species_check" CHECK ("species" IN ('dog', 'cat', 'other')),
  ADD CONSTRAINT "lost_found_reports_status_check"
    CHECK ("status" IN ('active', 'reunited', 'closed', 'hidden')),
  ADD CONSTRAINT "lost_found_reports_publisher_type_check"
    CHECK ("publisher_type" IN ('person', 'organization')),
  ADD CONSTRAINT "lost_found_reports_photo_refs_check"
    CHECK (COALESCE(cardinality("photo_refs"), 0) <= 3),
  ADD CONSTRAINT "lost_found_reports_lengths_check" CHECK (
    char_length("description") BETWEEN 1 AND 600
    AND char_length("neighborhood") BETWEEN 1 AND 120
    AND char_length("city") BETWEEN 1 AND 80
    AND char_length("department") BETWEEN 1 AND 80
    AND char_length("contact_name") BETWEEN 1 AND 80
    AND ("pet_name" IS NULL OR char_length("pet_name") <= 60)
    AND ("private_detail" IS NULL OR char_length("private_detail") <= 300)
    AND ("contact_phone" IS NULL OR char_length("contact_phone") <= 30)
  ),
  ADD CONSTRAINT "lost_found_reports_flag_count_check" CHECK ("flag_count" >= 0);
ALTER TABLE "lost_found_report_flags"
  ADD CONSTRAINT "lost_found_report_flags_reason_check"
    CHECK ("reason" IN ('scam', 'fake', 'offensive', 'already_home', 'other')),
  ADD CONSTRAINT "lost_found_report_flags_note_check"
    CHECK ("note" IS NULL OR char_length("note") <= 300);

-- ============================================================================
-- ROW-LEVEL SECURITY (RNF03). Ambas tablas son datos de negocio por tenant.
-- ============================================================================

ALTER TABLE "lost_found_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lost_found_reports" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "lost_found_reports"
  USING ("organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

ALTER TABLE "lost_found_report_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lost_found_report_flags" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "lost_found_report_flags"
  USING ("organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_org_id', true), '')::uuid);

-- ============================================================================
-- MÍNIMO PRIVILEGIO. La app publica (INSERT) y lee sus propios avisos bajo
-- RLS. No puede editar ni borrar: el estado (volvió a casa, cerrar, renovar,
-- ocultar) solo cambia por las funciones de abajo, que validan cada paso. Los
-- reportes de la comunidad solo se escriben por función.
-- ============================================================================

GRANT SELECT, INSERT ON "lost_found_reports" TO adoptafacil_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "lost_found_reports" FROM adoptafacil_app;
GRANT SELECT ON "lost_found_report_flags" TO adoptafacil_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "lost_found_report_flags" FROM adoptafacil_app;

-- Todo aviso nace activo, sin reportes ni moderación y con 30 días de
-- vigencia, lo envíe quien lo envíe (Prisma manda los defaults).
CREATE OR REPLACE FUNCTION lost_found_report_born_active()
  RETURNS TRIGGER
  LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.status := 'active';
  NEW.flag_count := 0;
  NEW.moderation_reason := NULL;
  NEW.moderated_by_user_id := NULL;
  NEW.moderated_at := NULL;
  NEW.closed_at := NULL;
  NEW.photo_refs := COALESCE(NEW.photo_refs, ARRAY[]::TEXT[]);
  NEW.expires_at := CURRENT_TIMESTAMP + INTERVAL '30 days';
  RETURN NEW;
END;
$$;

CREATE TRIGGER lost_found_report_born_active
  BEFORE INSERT ON "lost_found_reports"
  FOR EACH ROW EXECUTE FUNCTION lost_found_report_born_active();

-- ============================================================================
-- VISTA PÚBLICA — funciones SECURITY DEFINER acotadas: solo columnas públicas.
-- Nunca el teléfono ni la señal particular.
-- ============================================================================

CREATE OR REPLACE FUNCTION lost_found_report_public_json(r "lost_found_reports")
  RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', r.id,
    'kind', r.kind,
    'species', r.species,
    'petName', r.pet_name,
    'description', r.description,
    'department', r.department,
    'city', r.city,
    'neighborhood', r.neighborhood,
    'happenedOn', to_char(r.happened_on, 'YYYY-MM-DD'),
    'photoRefs', to_jsonb(COALESCE(r.photo_refs, ARRAY[]::TEXT[])),
    'status', r.status,
    'publisher', CASE
      WHEN r.publisher_type = 'organization' THEN (
        -- Solo una organización APROBADA se muestra con su nombre y su portal:
        -- así nadie se hace pasar por una fundación real con una cuenta nueva.
        SELECT CASE WHEN o.status = 'approved'
          THEN jsonb_build_object('type', 'organization', 'name', o.name, 'slug', p.slug)
          ELSE jsonb_build_object('type', 'organization', 'name', 'Una organización')
        END
        FROM "organizations" o
        LEFT JOIN "organization_profiles" p ON p.organization_id = o.id
        WHERE o.id = r.organization_id
      )
      ELSE jsonb_build_object('type', 'person', 'name', r.publisher_name)
    END,
    'createdAt', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt', to_char(r.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
$$;

-- Activos y vigentes (o, con p_reunited, los reencuentros de los últimos 60
-- días). Filtros opcionales por tipo, especie y ciudad.
CREATE OR REPLACE FUNCTION public_lost_found_reports(
  p_limit INTEGER, p_offset INTEGER, p_kind TEXT, p_species TEXT, p_city TEXT, p_reunited BOOLEAN
)
  RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH filtered AS (
    SELECT r.* FROM "lost_found_reports" r
    WHERE (
        (COALESCE(p_reunited, false) = false
          AND r.status = 'active' AND r.expires_at > CURRENT_TIMESTAMP)
        OR (COALESCE(p_reunited, false) = true
          AND r.status = 'reunited' AND r.closed_at > CURRENT_TIMESTAMP - INTERVAL '60 days')
      )
      AND (p_kind IS NULL OR r.kind = p_kind)
      AND (p_species IS NULL OR r.species = p_species)
      AND (p_city IS NULL OR lower(btrim(r.city)) = lower(btrim(p_city)))
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(lost_found_report_public_json(page) ORDER BY page.created_at DESC)
      FROM (
        SELECT * FROM filtered ORDER BY created_at DESC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 24), 1), 50)
        OFFSET GREATEST(COALESCE(p_offset, 0), 0)
      ) page
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered)
  );
$$;

-- Un aviso: activo y vigente, o ya reunido (el enlace compartido muestra el
-- final feliz en lugar de un error).
CREATE OR REPLACE FUNCTION public_lost_found_report(p_id UUID)
  RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT lost_found_report_public_json(r)
  FROM "lost_found_reports" r
  WHERE r.id = p_id
    AND ((r.status = 'active' AND r.expires_at > CURRENT_TIMESTAMP) OR r.status = 'reunited');
$$;

-- Contacto de un aviso activo, solo para una cuenta con sesión (lo exige el
-- controller). Cada consulta queda en la auditoría del tenant que publicó:
-- quien publicó (y la plataforma) puede saber qué cuenta vio su teléfono.
CREATE OR REPLACE FUNCTION lost_found_report_contact(p_id UUID, p_viewer_user_id UUID)
  RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row "lost_found_reports";
BEGIN
  SELECT * INTO v_row FROM "lost_found_reports"
   WHERE id = p_id AND status = 'active' AND expires_at > CURRENT_TIMESTAMP
     AND contact_phone IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report not found';
  END IF;

  INSERT INTO audit_logs (
    id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at
  ) VALUES (
    gen_random_uuid(), v_row.organization_id, p_viewer_user_id,
    'lost_found_report.contact_viewed', 'lost_found_report', v_row.id::text,
    '{}'::jsonb, CURRENT_TIMESTAMP
  );

  RETURN jsonb_build_object('contactName', v_row.contact_name, 'contactPhone', v_row.contact_phone);
END;
$$;

-- Reportar un aviso (cualquier cuenta con sesión, nunca sobre su propio
-- tenant). Uno por cuenta y aviso; con 3 reportes el aviso se oculta solo
-- hasta que la plataforma lo revise.
CREATE OR REPLACE FUNCTION lost_found_report_flag(
  p_id UUID, p_reporter_user_id UUID, p_reporter_org_id UUID, p_reason TEXT, p_note TEXT
)
  RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row "lost_found_reports";
BEGIN
  SELECT * INTO v_row FROM "lost_found_reports"
   WHERE id = p_id AND status IN ('active', 'reunited')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report not found';
  END IF;
  IF v_row.organization_id = p_reporter_org_id THEN
    RAISE EXCEPTION 'cannot flag own report';
  END IF;
  IF EXISTS (SELECT 1 FROM "lost_found_report_flags"
              WHERE report_id = p_id AND reporter_user_id = p_reporter_user_id) THEN
    RAISE EXCEPTION 'already flagged';
  END IF;

  INSERT INTO "lost_found_report_flags" (
    id, organization_id, report_id, reporter_user_id, reason, note, created_at
  ) VALUES (
    gen_random_uuid(), v_row.organization_id, p_id, p_reporter_user_id, p_reason,
    NULLIF(btrim(COALESCE(p_note, '')), ''), CURRENT_TIMESTAMP
  );

  UPDATE "lost_found_reports"
     SET flag_count = flag_count + 1,
         status = CASE WHEN flag_count + 1 >= 3 THEN 'hidden' ELSE status END,
         moderation_reason = CASE WHEN flag_count + 1 >= 3
           THEN 'Oculto automáticamente: 3 reportes de la comunidad'
           ELSE moderation_reason END,
         moderated_at = CASE WHEN flag_count + 1 >= 3 THEN CURRENT_TIMESTAMP ELSE moderated_at END,
         updated_at = CURRENT_TIMESTAMP
   WHERE id = p_id
   RETURNING * INTO v_row;

  INSERT INTO audit_logs (
    id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at
  ) VALUES (
    gen_random_uuid(), v_row.organization_id, p_reporter_user_id,
    CASE WHEN v_row.status = 'hidden' THEN 'lost_found_report.auto_hidden'
         ELSE 'lost_found_report.flagged' END,
    'lost_found_report', v_row.id::text,
    jsonb_build_object('reason', p_reason, 'flagCount', v_row.flag_count), CURRENT_TIMESTAMP
  );

  RETURN jsonb_build_object('flagCount', v_row.flag_count, 'hidden', v_row.status = 'hidden');
END;
$$;

-- Acciones de quien publicó (su tenant lo da el JWT, nunca el cliente):
--   reunited — activo → volvió a casa (se borra el teléfono)
--   close    — activo/reunido/oculto → cerrado (se borra el teléfono)
--   renew    — activo → 30 días más de vigencia
CREATE OR REPLACE FUNCTION lost_found_report_owner_action(
  p_id UUID, p_org_id UUID, p_user_id UUID, p_action TEXT
)
  RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row "lost_found_reports";
BEGIN
  SELECT * INTO v_row FROM "lost_found_reports"
   WHERE id = p_id AND organization_id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report not found';
  END IF;

  IF p_action = 'reunited' THEN
    IF v_row.status <> 'active' THEN
      RAISE EXCEPTION 'invalid transition';
    END IF;
    UPDATE "lost_found_reports"
       SET status = 'reunited', contact_phone = NULL, closed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = p_id RETURNING * INTO v_row;
  ELSIF p_action = 'close' THEN
    IF v_row.status = 'closed' THEN
      RAISE EXCEPTION 'invalid transition';
    END IF;
    UPDATE "lost_found_reports"
       SET status = 'closed', contact_phone = NULL,
           closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
     WHERE id = p_id RETURNING * INTO v_row;
  ELSIF p_action = 'renew' THEN
    IF v_row.status <> 'active' THEN
      RAISE EXCEPTION 'invalid transition';
    END IF;
    UPDATE "lost_found_reports"
       SET expires_at = CURRENT_TIMESTAMP + INTERVAL '30 days', updated_at = CURRENT_TIMESTAMP
     WHERE id = p_id RETURNING * INTO v_row;
  ELSE
    RAISE EXCEPTION 'lost_found_report_owner_action: invalid action "%"', p_action;
  END IF;

  INSERT INTO audit_logs (
    id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at
  ) VALUES (
    gen_random_uuid(), v_row.organization_id, p_user_id,
    'lost_found_report.' || p_action, 'lost_found_report', v_row.id::text,
    '{}'::jsonb, CURRENT_TIMESTAMP
  );

  RETURN jsonb_build_object('id', v_row.id, 'status', v_row.status);
END;
$$;

-- ============================================================================
-- MODERACIÓN DE PLATAFORMA (PlatformAdmin/PlatformSuperAdmin, en el
-- controller). Sin teléfono. Cada decisión queda en la auditoría del tenant.
-- ============================================================================

CREATE OR REPLACE FUNCTION lost_found_moderation_queue(
  p_limit INTEGER, p_offset INTEGER, p_status TEXT
)
  RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH filtered AS (
    SELECT r.* FROM "lost_found_reports" r
    WHERE CASE WHEN p_status IS NULL
      THEN (r.status = 'hidden' OR (r.flag_count > 0 AND r.status IN ('active', 'reunited')))
      ELSE r.status = p_status END
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(lost_found_report_public_json(page)
        || jsonb_build_object(
             'organizationId', page.organization_id,
             'moderationStatus', page.status,
             'flagCount', page.flag_count,
             'moderationReason', page.moderation_reason,
             'flagReasons', COALESCE((
               SELECT jsonb_agg(DISTINCT f.reason) FROM "lost_found_report_flags" f
               WHERE f.report_id = page.id
             ), '[]'::jsonb))
        ORDER BY page.flag_count DESC, page.updated_at DESC)
      FROM (
        SELECT * FROM filtered ORDER BY flag_count DESC, updated_at DESC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50)
        OFFSET GREATEST(COALESCE(p_offset, 0), 0)
      ) page
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered)
  );
$$;

CREATE OR REPLACE FUNCTION lost_found_report_moderate(
  p_id UUID, p_decision TEXT, p_reviewer_user_id UUID, p_reason TEXT
)
  RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_row "lost_found_reports";
  v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF p_decision NOT IN ('hide', 'restore') THEN
    RAISE EXCEPTION 'lost_found_report_moderate: invalid decision "%"', p_decision;
  END IF;
  IF p_decision = 'hide' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'a reason is required';
  END IF;

  SELECT * INTO v_row FROM "lost_found_reports" WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report not found';
  END IF;

  IF p_decision = 'hide' THEN
    IF v_row.status NOT IN ('active', 'reunited') THEN
      RAISE EXCEPTION 'invalid transition';
    END IF;
    UPDATE "lost_found_reports"
       SET status = 'hidden', moderation_reason = v_reason,
           moderated_by_user_id = p_reviewer_user_id, moderated_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = p_id RETURNING * INTO v_row;
  ELSE
    IF v_row.status <> 'hidden' THEN
      RAISE EXCEPTION 'invalid transition';
    END IF;
    -- Restaurar limpia el contador: los reportes quedan registrados, pero el
    -- aviso no vuelve a ocultarse por los mismos.
    UPDATE "lost_found_reports"
       SET status = 'active', flag_count = 0, moderation_reason = NULL,
           moderated_by_user_id = p_reviewer_user_id, moderated_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = p_id RETURNING * INTO v_row;
  END IF;

  INSERT INTO audit_logs (
    id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at
  ) VALUES (
    gen_random_uuid(), v_row.organization_id, p_reviewer_user_id,
    'lost_found_report.' || CASE WHEN p_decision = 'hide' THEN 'hidden' ELSE 'restored' END,
    'lost_found_report', v_row.id::text,
    jsonb_build_object('decision', p_decision, 'reason', v_reason), CURRENT_TIMESTAMP
  );

  RETURN lost_found_report_public_json(v_row)
    || jsonb_build_object(
         'organizationId', v_row.organization_id,
         'moderationStatus', v_row.status,
         'flagCount', v_row.flag_count,
         'moderationReason', v_row.moderation_reason,
         'flagReasons', COALESCE((
           SELECT jsonb_agg(DISTINCT f.reason) FROM "lost_found_report_flags" f
           WHERE f.report_id = v_row.id
         ), '[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION lost_found_report_public_json("lost_found_reports") FROM PUBLIC;
REVOKE ALL ON FUNCTION public_lost_found_reports(INTEGER, INTEGER, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public_lost_found_report(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION lost_found_report_contact(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION lost_found_report_flag(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION lost_found_report_owner_action(UUID, UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION lost_found_moderation_queue(INTEGER, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION lost_found_report_moderate(UUID, TEXT, UUID, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public_lost_found_reports(INTEGER, INTEGER, TEXT, TEXT, TEXT, BOOLEAN) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION public_lost_found_report(UUID) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION lost_found_report_contact(UUID, UUID) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION lost_found_report_flag(UUID, UUID, UUID, TEXT, TEXT) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION lost_found_report_owner_action(UUID, UUID, UUID, TEXT) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION lost_found_moderation_queue(INTEGER, INTEGER, TEXT) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION lost_found_report_moderate(UUID, TEXT, UUID, TEXT) TO adoptafacil_app;
