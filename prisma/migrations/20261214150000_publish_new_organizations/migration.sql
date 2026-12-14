-- Publicar sin esperar aprobación (decisión del dueño, 2026-12-14).
--
-- Antes, una organización nueva nacía en 'draft' y su portal y sus animales
-- quedaban ocultos hasta que su Owner la enviaba a revisión y la plataforma la
-- aprobaba a mano. Casi ninguna llegaba a ese punto. Ahora el portal, los
-- animales en adopción y las solicitudes de adopción quedan abiertos para toda
-- organización que no esté 'rejected' ni 'suspended'; el portal expone `isNew`
-- (todavía no aprobada) para mostrar "Organización nueva · en verificación".
--
-- Lo que mueve dinero NO cambia: donaciones, apadrinamientos y custodia exigen
-- 'approved' en la API (OrganizationCollectionEligibilityService); campañas,
-- café, directorio de donaciones, transparencia, marketplace, necesidades de
-- recursos y voluntariado siguen filtrando 'approved' en sus funciones.
--
-- Mismas funciones SECURITY DEFINER de antes (CREATE OR REPLACE conserva sus
-- permisos de EXECUTE); el único cambio es el filtro de estado y `isNew`.
--
-- Rollback: re-crear estas 7 funciones desde su migración anterior
-- (filtro `status = 'approved'`, sin `isNew`).

CREATE OR REPLACE FUNCTION public.organization_public(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'id', o.id,
    'name', o.name,
    -- Todavía no aprobada por la plataforma: el portal muestra "Organización nueva".
    'isNew', o.status <> 'approved',
    'slug', p.slug,
    'subdomain', p.subdomain,
    'description', p.description,
    'logoUrl', p.logo_url,
    'coverPhotos', to_jsonb(COALESCE(p.cover_photos, ARRAY[]::text[])),
    'location', p.location,
    'socialLinks', p.social_links,
    'whatsapp', p.whatsapp,
    'contactEmail', p.contact_email,
    'formalizationState', p.formalization_state,
    'rteVigente', p.rte_vigente,
    'verificationLevel', p.verification_level,
    -- NIT (transparency) only once formalized; NULL otherwise. Never phone/legal_name.
    'nit', CASE
             WHEN p.formalization_state IN ('formalizada', 'esal', 'esal_rte') THEN p.nit
             ELSE NULL
           END,
    -- organizationType gated by the platform policy (T-030): 'all' → always;
    -- 'formalized_only' (default) → only for Formalizada/ESAL orgs.
    'organizationType', CASE
             WHEN COALESCE(
                    (SELECT show_organization_type FROM platform_settings WHERE id = 'global'),
                    'formalized_only'
                  ) = 'all'
                  OR p.formalization_state IN ('formalizada', 'esal', 'esal_rte')
             THEN p.organization_type
             ELSE NULL
           END,
    -- S2-PORTAL: contenido de las nuevas tabs "Nosotros"/"Información". NULL
    -- (u objeto vacío) ⇒ el frontend oculta la tab correspondiente.
    'aboutUs', p.about_us,
    'extendedContact', p.extended_contact
  )
  FROM organization_profiles p
  JOIN organizations o ON o.id = p.organization_id
  WHERE p.slug = p_slug
    AND o.status IN ('draft', 'pending_review', 'observed', 'approved');
$function$

;

CREATE OR REPLACE FUNCTION public.organization_slug_by_subdomain(p_subdomain text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.slug
  FROM organization_profiles p
  JOIN organizations o ON o.id = p.organization_id
  WHERE p.subdomain = p_subdomain
    AND o.status IN ('draft', 'pending_review', 'observed', 'approved');
$function$

;

CREATE OR REPLACE FUNCTION public.public_org_adoptable_animals(p_slug text, p_limit integer, p_offset integer, p_species text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org UUID;
  v_total BIGINT;
  v_items JSONB;
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  SELECT p.organization_id INTO v_org
  FROM organization_profiles p
  JOIN organizations o ON o.id = p.organization_id
  WHERE p.slug = p_slug
    AND o.status IN ('draft', 'pending_review', 'observed', 'approved');
  IF v_org IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*) INTO v_total
  FROM animals a
  WHERE a.organization_id = v_org
    AND a.is_active = TRUE
    AND a.status IN ('available', 'in_process')
    AND (p_species IS NULL OR a.species = p_species);

  SELECT COALESCE(jsonb_agg(row.obj ORDER BY row.created_at DESC), '[]'::jsonb) INTO v_items
  FROM (
    SELECT
      jsonb_build_object(
        'id', a.id,
        'publicCode', a.public_code,
        'organizationId', a.organization_id,
        'name', a.name,
        'species', a.species,
        'sex', a.sex,
        'size', a.size,
        'status', a.status,
        'breed', COALESCE(b.name, a.custom_breed),
        'primaryPhotoRef', (
          SELECT p.storage_ref
          FROM animal_photos p
          WHERE p.animal_id = a.id
          ORDER BY p."order" ASC, p.created_at ASC
          LIMIT 1
        ),
        -- Raw age inputs for the API to DERIVE computedAge; never surfaced as DOB.
        'birthDate', a.birth_date,
        'approximateAgeMonths', a.approximate_age_months,
        'createdAt', a.created_at
      ) AS obj,
      a.created_at AS created_at
    FROM animals a
    LEFT JOIN animal_breeds b ON b.id = a.breed_id
    WHERE a.organization_id = v_org
      AND a.is_active = TRUE
      AND a.status IN ('available', 'in_process')
      AND (p_species IS NULL OR a.species = p_species)
    ORDER BY a.created_at DESC
    LIMIT v_limit OFFSET v_offset
  ) row;

  RETURN jsonb_build_object(
    'items', COALESCE(v_items, '[]'::jsonb),
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$function$

;

CREATE OR REPLACE FUNCTION public.public_org_adoptable_animal(p_slug text, p_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org UUID;
  v_ref TEXT := lower(btrim(COALESCE(p_ref, '')));
  v_item JSONB;
BEGIN
  SELECT p.organization_id INTO v_org
  FROM organization_profiles p
  JOIN organizations o ON o.id = p.organization_id
  WHERE p.slug = p_slug
    AND o.status IN ('draft', 'pending_review', 'observed', 'approved');
  IF v_org IS NULL OR v_ref = '' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', a.id,
    'publicCode', a.public_code,
    'organizationId', a.organization_id,
    'name', a.name,
    'species', a.species,
    'sex', a.sex,
    'size', a.size,
    'status', a.status,
    'breed', COALESCE(b.name, a.custom_breed),
    'primaryPhotoRef', (
      SELECT p.storage_ref
      FROM animal_photos p
      WHERE p.animal_id = a.id
      ORDER BY p."order" ASC, p.created_at ASC
      LIMIT 1
    ),
    'birthDate', a.birth_date,
    'approximateAgeMonths', a.approximate_age_months,
    'createdAt', a.created_at
  ) INTO v_item
  FROM animals a
  LEFT JOIN animal_breeds b ON b.id = a.breed_id
  WHERE a.organization_id = v_org
    AND a.is_active = TRUE
    AND a.status IN ('available', 'in_process')
    AND (a.public_code = v_ref OR a.id::text = v_ref)
  LIMIT 1;

  RETURN v_item;
END;
$function$

;

CREATE OR REPLACE FUNCTION public.public_adoptable_animals(p_limit integer, p_offset integer, p_species text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_after_created_at timestamp without time zone DEFAULT NULL::timestamp without time zone, p_after_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total BIGINT;
  v_items JSONB;
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  -- Con cursor no se usa OFFSET; sin cursor, OFFSET acotado (la web pide a lo
  -- sumo 10 páginas de 50).
  v_offset INTEGER := CASE
    WHEN p_after_created_at IS NOT NULL THEN 0
    ELSE LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000)
  END;
  v_city TEXT := NULLIF(lower(btrim(COALESCE(p_city, ''))), '');
BEGIN
  SELECT count(*) INTO v_total
  FROM animals a
  JOIN organizations o ON o.id = a.organization_id AND o.status IN ('draft', 'pending_review', 'observed', 'approved')
  JOIN organization_profiles op ON op.organization_id = a.organization_id AND op.slug IS NOT NULL
  WHERE a.is_active = TRUE
    AND a.status IN ('available', 'in_process')
    AND (p_species IS NULL OR a.species = p_species)
    AND (v_city IS NULL OR lower(op.location->>'city') = v_city);

  SELECT COALESCE(jsonb_agg(page.obj ORDER BY page.created_at DESC, page.id DESC), '[]'::jsonb)
    INTO v_items
  FROM (
    SELECT
      jsonb_build_object(
        'id', a.id,
        'publicCode', a.public_code,
        'organizationId', a.organization_id,
        'name', a.name,
        'species', a.species,
        'sex', a.sex,
        'size', a.size,
        'status', a.status,
        'breed', COALESCE(b.name, a.custom_breed),
        'primaryPhotoRef', (
          SELECT p.storage_ref
          FROM animal_photos p
          WHERE p.animal_id = a.id
          ORDER BY p."order" ASC, p.created_at ASC
          LIMIT 1
        ),
        -- Datos crudos de edad para que la API DERIVE computedAge; nunca la fecha.
        'birthDate', a.birth_date,
        'approximateAgeMonths', a.approximate_age_months,
        'createdAt', a.created_at,
        'organization', jsonb_build_object(
          'id', o.id,
          'name', o.name,
          'slug', op.slug,
          'logoUrl', op.logo_url,
          'city', op.location->>'city'
        )
      ) AS obj,
      a.created_at,
      a.id
    FROM animals a
    JOIN organizations o ON o.id = a.organization_id AND o.status IN ('draft', 'pending_review', 'observed', 'approved')
    JOIN organization_profiles op ON op.organization_id = a.organization_id AND op.slug IS NOT NULL
    LEFT JOIN animal_breeds b ON b.id = a.breed_id
    WHERE a.is_active = TRUE
      AND a.status IN ('available', 'in_process')
      AND (p_species IS NULL OR a.species = p_species)
      AND (v_city IS NULL OR lower(op.location->>'city') = v_city)
      AND (
        p_after_created_at IS NULL
        OR (a.created_at, a.id) < (p_after_created_at, COALESCE(p_after_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
      )
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT v_limit OFFSET v_offset
  ) page;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
END;
$function$

;

CREATE OR REPLACE FUNCTION public.public_adoption_network(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH base AS (
    SELECT
      a.id,
      a.created_at,
      a.organization_id,
      o.name,
      op.slug,
      op.logo_url,
      NULLIF(btrim(op.location->>'city'), '') AS city
    FROM animals a
    JOIN organizations o ON o.id = a.organization_id AND o.status IN ('draft', 'pending_review', 'observed', 'approved')
    JOIN organization_profiles op ON op.organization_id = a.organization_id AND op.slug IS NOT NULL
    WHERE a.is_active = TRUE
      AND a.status IN ('available', 'in_process')
  ),
  orgs AS (
    SELECT organization_id, name, slug, logo_url, city,
           count(*) AS animals, max(created_at) AS last_at
    FROM base
    GROUP BY organization_id, name, slug, logo_url, city
  ),
  top_orgs AS (
    SELECT * FROM orgs
    ORDER BY animals DESC, last_at DESC, organization_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 24)
  )
  SELECT jsonb_build_object(
    'animals', (SELECT count(*) FROM base),
    'organizations', (SELECT count(*) FROM orgs),
    'cities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('city', c.city, 'count', c.n) ORDER BY c.n DESC, c.city)
      FROM (SELECT city, count(*) AS n FROM base WHERE city IS NOT NULL GROUP BY city) c
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', t.organization_id,
          'name', t.name,
          'slug', t.slug,
          'logoUrl', t.logo_url,
          'city', t.city,
          'animals', t.animals,
          'photoRefs', COALESCE((
            SELECT jsonb_agg(x.ref)
            FROM (
              SELECT ph.storage_ref AS ref
              FROM base b
              JOIN LATERAL (
                SELECT p.storage_ref
                FROM animal_photos p
                WHERE p.animal_id = b.id
                ORDER BY p."order" ASC, p.created_at ASC
                LIMIT 1
              ) ph ON TRUE
              WHERE b.organization_id = t.organization_id
              ORDER BY b.created_at DESC
              LIMIT 3
            ) x
          ), '[]'::jsonb)
        )
        ORDER BY t.animals DESC, t.last_at DESC, t.organization_id
      )
      FROM top_orgs t
    ), '[]'::jsonb)
  );
$function$

;

CREATE OR REPLACE FUNCTION public.create_adoption_request(p_organization_id uuid, p_animal_id uuid, p_animal_snapshot jsonb, p_applicant_user_id uuid, p_applicant jsonb, p_message text, p_questionnaire jsonb)
 RETURNS adoption_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_animal "animals"%ROWTYPE;
  v_snapshot JSONB;
  v_row "adoption_requests"%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organizations" WHERE id = p_organization_id AND status IN ('draft', 'pending_review', 'observed', 'approved')
  ) THEN
    RAISE EXCEPTION 'adoption_animal_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_animal
  FROM "animals"
  WHERE id = p_animal_id
    AND organization_id = p_organization_id
    AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'adoption_animal_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_animal.status <> 'available' THEN
    RAISE EXCEPTION 'adoption_animal_unavailable' USING ERRCODE = 'P0001';
  END IF;

  IF p_questionnaire IS NULL OR jsonb_typeof(p_questionnaire) <> 'object' THEN
    RAISE EXCEPTION 'adoption_questionnaire_required' USING ERRCODE = 'P0001';
  END IF;

  v_snapshot := jsonb_build_object(
    'animalId', v_animal.id,
    'name', v_animal.name,
    'species', v_animal.species
  );
  IF p_animal_snapshot ? 'photoUrl' AND jsonb_typeof(p_animal_snapshot->'photoUrl') = 'string' THEN
    v_snapshot := v_snapshot || jsonb_build_object('photoUrl', p_animal_snapshot->>'photoUrl');
  END IF;

  INSERT INTO "adoption_requests" (
    "id", "organization_id", "animal_id", "animal_snapshot",
    "applicant_user_id", "applicant", "message", "questionnaire", "status", "updated_at"
  )
  VALUES (
    gen_random_uuid(), p_organization_id, v_animal.id, v_snapshot,
    p_applicant_user_id, p_applicant, p_message, p_questionnaire, 'new', CURRENT_TIMESTAMP
  )
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$function$

;

