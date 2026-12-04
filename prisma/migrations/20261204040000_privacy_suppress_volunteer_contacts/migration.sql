-- ============================================================================
-- Supresión (Ley 1581): también el voluntariado y el correo masivo
-- (auditoría run-final, B16).
--
-- `create_volunteer_enrollment` copia el nombre y el correo de la persona en la
-- inscripción de cada organización, y la supresión no los tocaba. Además el
-- correo suprimido nunca entraba a `email_suppressions`, que es lo único que
-- consultan los envíos masivos y el adaptador de plantillas.
--
-- Se redefine `privacy_suppress_person` (todo lo anterior sigue igual) para:
--   1. vetar la dirección original para todo correo masivo ('bulk');
--   2. anonimizar sus inscripciones de voluntariado.
-- Los certificados de voluntariado ya emitidos conservan el nombre: son el
-- soporte de lo que se certificó (queda en la lista de lo conservado).
-- Se corrige también lo ya suprimido: la copia de la inscripción es la única
-- que conserva el correo original, así que se veta antes de borrarla.
-- ============================================================================

CREATE OR REPLACE FUNCTION privacy_suppress_person(p_user_id UUID)
  RETURNS JSONB
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  u users%ROWTYPE;
  v_placeholder TEXT := 'suprimido-' || p_user_id::text || '@titular.invalid';
  v_name CONSTANT TEXT := 'Titular suprimido';
  v_files JSONB;
  v_posts INTEGER;
BEGIN
  SELECT * INTO u FROM users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF u.account_type <> 'person' THEN
    RAISE EXCEPTION 'privacy_suppress_person: only person accounts' USING ERRCODE = '22023';
  END IF;

  -- Archivos de sus publicaciones (la API los borra del almacenamiento).
  SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) INTO v_files FROM (
    SELECT i.storage_ref AS k FROM community_post_images i
      JOIN community_posts p ON p.id = i.post_id WHERE p.author_user_id = u.id
    UNION ALL
    SELECT i.poster_ref FROM community_post_images i
      JOIN community_posts p ON p.id = i.post_id
      WHERE p.author_user_id = u.id AND i.poster_ref IS NOT NULL
  ) f;

  DELETE FROM community_posts WHERE author_user_id = u.id;
  GET DIAGNOSTICS v_posts = ROW_COUNT;
  UPDATE community_comments
     SET author_name = v_name, body = '[Comentario eliminado a solicitud del titular]'
   WHERE author_user_id = u.id;
  UPDATE community_service_listing_reviews
     SET author_name = v_name, comment = NULL
   WHERE author_user_id = u.id;
  DELETE FROM community_pet_profiles WHERE owner_user_id = u.id;
  DELETE FROM notification_reads WHERE user_id = u.id;
  DELETE FROM user_notifications WHERE user_id = u.id;
  DELETE FROM refresh_tokens WHERE user_id = u.id;
  DELETE FROM password_reset_tokens WHERE user_id = u.id;
  DELETE FROM auth_mfa_factors WHERE user_id = u.id;
  DELETE FROM push_subscriptions WHERE user_id = u.id;
  -- Avisos del directorio que publicó desde su cuenta personal: se ocultan y
  -- se vacían sus datos de contacto (las reseñas de terceros se conservan).
  UPDATE community_service_listings
     SET name = v_name || ' ' || left(id::text, 8), description = NULL, address = NULL,
         phone = NULL, whatsapp = NULL, website = NULL, email = NULL, updated_at = now()
   WHERE created_by_user_id = u.id AND organization_id = u.organization_id;
  -- Aparte: el trigger de re-revisión devuelve a 'pending' todo cambio de
  -- contenido; un cambio SOLO de estado lo deja en 'hidden' (fuera de la cola).
  UPDATE community_service_listings
     SET status = 'hidden', updated_at = now()
   WHERE created_by_user_id = u.id AND organization_id = u.organization_id;

  -- run-final B16: la dirección queda vetada para todo correo masivo, de
  -- cualquier organización (cubre copias que se conservan por deber legal, como
  -- el pagador de una donación), y su inscripción como voluntario deja de
  -- guardar su nombre y correo en cada organización.
  INSERT INTO email_suppressions (email_hash, category, source)
  SELECT DISTINCT encode(sha256(convert_to(lower(btrim(e)), 'UTF8')), 'hex'), 'bulk', 'privacy_suppression'
    FROM unnest(ARRAY[
      u.email,
      (SELECT c.email FROM auth_credentials c WHERE c.user_id = u.id)
    ]) AS e
   WHERE e IS NOT NULL AND btrim(e) <> ''
  ON CONFLICT (email_hash, category) DO NOTHING;
  UPDATE volunteer_enrollments
     SET volunteer_name = v_name, volunteer_email = v_placeholder
   WHERE volunteer_user_id = u.id;

  UPDATE auth_credentials
     SET email = v_placeholder,
         -- Not a valid hash of any password: login can never succeed.
         password_hash = '!suppressed:' || md5(random()::text || clock_timestamp()::text),
         auth_provider = 'password',
         google_sub = NULL,
         updated_at = now()
   WHERE user_id = u.id;
  UPDATE users
     SET display_name = v_name, email = v_placeholder,
         phone = NULL, document_id = NULL, address = NULL, updated_at = now()
   WHERE id = u.id;
  UPDATE organizations SET name = v_name, updated_at = now() WHERE id = u.organization_id;

  RETURN jsonb_build_object('postsDeleted', v_posts, 'storageKeys', v_files);
END;
$$;

REVOKE ALL ON FUNCTION privacy_suppress_person(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy_suppress_person(UUID) TO adoptafacil_app;

-- Titulares ya suprimidos antes de esta corrección.
INSERT INTO email_suppressions (email_hash, category, source)
SELECT DISTINCT encode(sha256(convert_to(lower(btrim(ve.volunteer_email)), 'UTF8')), 'hex'),
       'bulk', 'privacy_suppression'
  FROM volunteer_enrollments ve
  JOIN users u ON u.id = ve.volunteer_user_id
 WHERE u.email LIKE 'suprimido-%@titular.invalid'
   AND ve.volunteer_email NOT LIKE 'suprimido-%@titular.invalid'
ON CONFLICT (email_hash, category) DO NOTHING;
UPDATE volunteer_enrollments ve
   SET volunteer_name = 'Titular suprimido', volunteer_email = u.email
  FROM users u
 WHERE u.id = ve.volunteer_user_id
   AND u.email LIKE 'suprimido-%@titular.invalid'
   AND ve.volunteer_email <> u.email;
