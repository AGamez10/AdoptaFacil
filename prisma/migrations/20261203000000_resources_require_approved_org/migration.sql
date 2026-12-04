-- Run-final M4: el banco de recursos entre organizaciones y personas solo
-- admite organizaciones APROBADAS por la plataforma (docs/seguridad/
-- roles-y-organizaciones.md). Una organización en borrador, en revisión,
-- observada, rechazada o suspendida no toma ofrecimientos abiertos de personas
-- ni recibe ofertas en sus necesidades. Misma firma, mismos permisos: solo se
-- añade la condición de estado.

CREATE OR REPLACE FUNCTION claim_resource_open_offer(
  p_open_offer_id UUID, p_org_id UUID, p_need_id UUID, p_need_title TEXT
)
  RETURNS TABLE (
    offer_id UUID, need_id UUID, need_created BOOLEAN, donor_user_id UUID, donor_org_id UUID,
    title TEXT, quantity INTEGER, unit TEXT
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_open "resource_open_offers";
  v_need "resource_needs";
  v_offer_id UUID := gen_random_uuid();
BEGIN
  -- Run-final M4: solo una organización aprobada toma ofrecimientos de personas.
  IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = p_org_id AND "status" = 'approved') THEN
    RETURN;
  END IF;

  SELECT * INTO v_open FROM "resource_open_offers" WHERE "id" = p_open_offer_id FOR UPDATE;
  IF NOT FOUND OR v_open."status" <> 'open' OR v_open."expires_at" <= CURRENT_TIMESTAMP
     OR v_open."organization_id" = p_org_id THEN
    RETURN;
  END IF;

  IF p_need_id IS NULL THEN
    INSERT INTO "resource_needs" (
      "id", "organization_id", "title", "description", "category", "quantity_needed", "unit", "status", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), p_org_id, left(COALESCE(NULLIF(btrim(p_need_title), ''), v_open."title"), 200),
      v_open."description", v_open."category", v_open."quantity", v_open."unit", 'needed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
    RETURNING * INTO v_need;
  ELSE
    SELECT * INTO v_need FROM "resource_needs"
      WHERE "id" = p_need_id AND "organization_id" = p_org_id
        AND "status" IN ('needed', 'partially_fulfilled')
        AND "category" = v_open."category"
        AND lower(btrim("unit")) = lower(btrim(v_open."unit"));
    IF NOT FOUND THEN
      RETURN;
    END IF;
  END IF;

  INSERT INTO "resource_offers" (
    "id", "organization_id", "need_id", "donor_user_id", "quantity_offered", "message", "status", "created_at", "updated_at"
  ) VALUES (
    v_offer_id, p_org_id, v_need."id", v_open."donor_user_id", v_open."quantity",
    left('Ofrecimiento abierto: ' || v_open."title" || COALESCE(' — ' || v_open."description", ''), 1000),
    'accepted', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  );

  INSERT INTO "resource_deliveries" (
    "id", "organization_id", "offer_id", "need_id", "status", "created_at", "updated_at"
  ) VALUES (
    gen_random_uuid(), p_org_id, v_offer_id, v_need."id", 'scheduled', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  );

  UPDATE "resource_open_offers"
    SET "status" = 'claimed',
        "claimed_by_organization_id" = p_org_id,
        "claimed_need_id" = v_need."id",
        "claimed_offer_id" = v_offer_id,
        "claimed_at" = CURRENT_TIMESTAMP,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = p_open_offer_id;

  RETURN QUERY SELECT v_offer_id, v_need."id", p_need_id IS NULL, v_open."donor_user_id", v_open."organization_id",
    v_open."title", v_open."quantity", v_open."unit";
END;
$$;

CREATE OR REPLACE FUNCTION create_resource_offer(
  p_need_id UUID,
  p_donor_user_id UUID,
  p_quantity_offered INTEGER,
  p_message TEXT
)
  RETURNS SETOF "resource_offers"
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_organization_id UUID; o "resource_offers";
BEGIN
  -- Run-final M4: la necesidad debe ser de una organización aprobada (la misma
  -- regla que su lectura pública, public_resource_need).
  SELECT n."organization_id" INTO v_organization_id
    FROM "resource_needs" n
    JOIN "organizations" org ON org."id" = n."organization_id"
    WHERE n."id" = p_need_id AND n."status" IN ('needed', 'partially_fulfilled')
      AND org."status" = 'approved';
  IF v_organization_id IS NULL THEN
    RETURN; -- necesidad desconocida o ya no acepta ofertas ⇒ 0 filas
  END IF;

  INSERT INTO "resource_offers" (
    "id", "organization_id", "need_id", "donor_user_id", "quantity_offered", "message", "status", "updated_at"
  ) VALUES (
    gen_random_uuid(), v_organization_id, p_need_id, p_donor_user_id, p_quantity_offered, p_message, 'offered', CURRENT_TIMESTAMP
  )
  RETURNING * INTO o;
  RETURN NEXT o;
END;
$$;
