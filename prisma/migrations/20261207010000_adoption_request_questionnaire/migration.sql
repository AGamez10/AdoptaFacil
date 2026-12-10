-- Solicitud de adopción estándar (RF10): la solicitud deja de ser nombre,
-- correo, teléfono y un mensaje, y pasa a llevar un cuestionario de evaluación
-- (hogar, convivencia, experiencia, expectativas, recursos y la autorización
-- de tratamiento de datos de la Ley 1581). Las cláusulas y compromisos siguen
-- en el contrato de adopción, que se genera al aprobar.
--
-- 1) Columna `questionnaire` (JSONB, NULL en las solicitudes anteriores). La
--    tabla ya tiene RLS ENABLE + FORCE + tenant_isolation; nada cambia ahí.
-- 2) `create_adoption_request` recibe el cuestionario. Se reemplaza la firma
--    de 6 argumentos (su único llamador es la API) para que no quede una vía
--    de alta sin cuestionario. Mismas verificaciones del animal y la org.
-- 3) `privacy_subject_data` entrega también el cuestionario al titular
--    (derecho de acceso, Ley 1581 art. 8). Solo cambia esa línea.

ALTER TABLE "adoption_requests" ADD COLUMN "questionnaire" JSONB;

DROP FUNCTION IF EXISTS create_adoption_request(UUID, UUID, JSONB, UUID, JSONB, TEXT);

CREATE OR REPLACE FUNCTION create_adoption_request(
  p_organization_id UUID,
  p_animal_id UUID,
  p_animal_snapshot JSONB,
  p_applicant_user_id UUID,
  p_applicant JSONB,
  p_message TEXT,
  p_questionnaire JSONB
)
  RETURNS "adoption_requests"
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = public
AS $$
DECLARE
  v_animal "animals"%ROWTYPE;
  v_snapshot JSONB;
  v_row "adoption_requests"%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organizations" WHERE id = p_organization_id AND status = 'approved'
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
$$;

REVOKE ALL ON FUNCTION create_adoption_request(UUID, UUID, JSONB, UUID, JSONB, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_adoption_request(UUID, UUID, JSONB, UUID, JSONB, TEXT, JSONB) TO adoptafacil_app;

CREATE OR REPLACE FUNCTION privacy_subject_data(p_user_id UUID)
  RETURNS JSONB
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  u users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'account', jsonb_build_object(
      'id', u.id,
      'accountType', u.account_type,
      'displayName', u.display_name,
      'email', u.email,
      'phone', u.phone,
      'documentId', u.document_id,
      'address', u.address,
      'authProvider', (SELECT auth_provider FROM auth_credentials WHERE user_id = u.id),
      'createdAt', u.created_at
    ),
    'donations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id,
        'organizationName', o.name,
        'amountCop', d.amount_charged,
        'status', d.status,
        'anonymous', d.anonymous,
        'payer', d.payer,
        'createdAt', d.created_at
      ) ORDER BY d.created_at DESC)
      FROM donations d JOIN organizations o ON o.id = d.organization_id
      WHERE d.donor_user_id = u.id
    ), '[]'::jsonb),
    'adoptionRequests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id,
        'organizationName', o.name,
        'animalName', a.animal_snapshot->>'name',
        'status', a.status,
        'applicant', a.applicant,
        'message', a.message,
        'questionnaire', a.questionnaire,
        'createdAt', a.created_at
      ) ORDER BY a.created_at DESC)
      FROM adoption_requests a JOIN organizations o ON o.id = a.organization_id
      WHERE a.applicant_user_id = u.id
    ), '[]'::jsonb),
    'sponsorships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'organizationName', o.name,
        'sponsorName', s.sponsor_name,
        'status', s.status,
        'startedAt', s.started_at
      ) ORDER BY s.started_at DESC)
      FROM sponsorships s JOIN organizations o ON o.id = s.organization_id
      WHERE s.sponsor_user_id = u.id
    ), '[]'::jsonb),
    'community', jsonb_build_object(
      'posts', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'type', p.type, 'title', p.title, 'body', p.body,
          'createdAt', p.created_at
        ) ORDER BY p.created_at DESC)
        FROM community_posts p WHERE p.author_user_id = u.id
      ), '[]'::jsonb),
      'comments', (SELECT count(*) FROM community_comments WHERE author_user_id = u.id),
      'petProfiles', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', pp.id, 'name', pp.name, 'species', pp.species))
        FROM community_pet_profiles pp WHERE pp.owner_user_id = u.id
      ), '[]'::jsonb),
      'serviceReviews', (
        SELECT count(*) FROM community_service_listing_reviews WHERE author_user_id = u.id
      )
    ),
    'legalAcceptances', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'document', la.document_key, 'version', la.document_version,
        'action', la.action, 'channel', la.channel, 'at', la.created_at
      ) ORDER BY la.created_at DESC)
      FROM legal_acceptances la WHERE la.user_id = u.id
    ), '[]'::jsonb),
    'thirdPartyConsents', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'organizationName', o.name, 'purpose', t.purpose,
        'grantedAt', t.granted_at, 'revokedAt', t.revoked_at
      ) ORDER BY t.granted_at DESC)
      FROM third_party_consents t JOIN organizations o ON o.id = t.organization_id
      WHERE t.subject_user_id = u.id
    ), '[]'::jsonb)
  );
END;
$$;
