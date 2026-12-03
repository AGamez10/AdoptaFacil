-- Auditoría run-final M3: un reembolso PARCIAL de Mercado Pago (el pago sigue
-- "approved"/la orden sigue "processed", con status_detail partially_refunded)
-- no restaba nada: la campaña seguía contando el monto completo y el
-- certificado tributario seguía vigente por dinero que volvió al donante.
--
-- * donation_refunds: el total reembolsado de una donación que sigue aprobada
--   (acumulado, como lo reporta Mercado Pago). Una fila por donación; solo
--   crece. Con RLS. La escribe solo la función DEFINER de abajo.
-- * campaign_funding_applications.refunded: cuánto del neto contado ya se
--   restó por reembolsos parciales, para que un reembolso total posterior
--   reste solo lo que falta (nunca dos veces).
-- * Cualquier reembolso, parcial o total, anula el certificado (no se
--   reemite por el monto que quedó: es una decisión tributaria que toma la
--   organización con su contador).

CREATE TABLE "donation_refunds" (
  "donation_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "refunded_amount" INTEGER NOT NULL,
  "first_refunded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "donation_refunds_pkey" PRIMARY KEY ("donation_id"),
  CONSTRAINT "donation_refunds_amount_check" CHECK ("refunded_amount" > 0)
);
CREATE INDEX "donation_refunds_organization_id_idx" ON "donation_refunds"("organization_id");
ALTER TABLE "donation_refunds" ADD CONSTRAINT "donation_refunds_donation_id_fkey"
  FOREIGN KEY ("donation_id") REFERENCES "donations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "donation_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "donation_refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "donation_refunds"
  USING (organization_id = current_setting('app.current_org_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.current_org_id', true)::uuid);
GRANT SELECT ON "donation_refunds" TO adoptafacil_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "donation_refunds" FROM adoptafacil_app;

ALTER TABLE "campaign_funding_applications"
  ADD COLUMN "refunded" INTEGER NOT NULL DEFAULT 0;

-- Registra el total reembolsado (acumulado) de una donación aprobada y no
-- reversada, y resta de su campaña solo lo nuevo. Idempotente: un total igual
-- o menor al ya registrado (notificación repetida o fuera de orden) no hace
-- nada. Devuelve fila solo cuando el total creció.
CREATE OR REPLACE FUNCTION apply_donation_partial_refund(p_collection_id TEXT, p_refunded_total INTEGER)
  RETURNS TABLE (
    organization_id UUID,
    donation_id UUID,
    previous_refunded INTEGER,
    refunded_amount INTEGER,
    campaign_id UUID,
    campaign_subtracted INTEGER,
    first_refund BOOLEAN
  )
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = public
AS $$
DECLARE
  d_id UUID;
  d_org UUID;
  d_status TEXT;
  prev INTEGER;
  a_campaign UUID;
  a_net INTEGER;
  a_refunded INTEGER;
  new_counted INTEGER;
  subtracted INTEGER := 0;
BEGIN
  IF p_refunded_total IS NULL OR p_refunded_total <= 0 THEN
    RETURN;
  END IF;
  SELECT dn.id, dn.organization_id, dn.status INTO d_id, d_org, d_status
    FROM donations dn WHERE dn.collection_id = p_collection_id
    FOR UPDATE;
  IF NOT FOUND OR d_status <> 'approved' THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM donation_reversals r WHERE r.donation_id = d_id) THEN
    RETURN; -- ya reversada por completo: no hay nada más que restar
  END IF;

  SELECT rf.refunded_amount INTO prev FROM donation_refunds rf WHERE rf.donation_id = d_id;
  IF prev IS NOT NULL AND prev >= p_refunded_total THEN
    RETURN; -- repetida o fuera de orden
  END IF;
  INSERT INTO donation_refunds ("donation_id", "organization_id", "refunded_amount")
    VALUES (d_id, d_org, p_refunded_total)
    ON CONFLICT ON CONSTRAINT donation_refunds_pkey DO UPDATE
      SET refunded_amount = EXCLUDED.refunded_amount, updated_at = CURRENT_TIMESTAMP;

  -- Campaña: lo contado es el neto; se resta lo reembolsado hasta agotarlo.
  SELECT a.campaign_id, a.net, a.refunded INTO a_campaign, a_net, a_refunded
    FROM campaign_funding_applications a
   WHERE a.collection_id = p_collection_id AND a.reversed_at IS NULL
   FOR UPDATE;
  IF FOUND THEN
    new_counted := LEAST(a_net, p_refunded_total);
    subtracted := GREATEST(new_counted - a_refunded, 0);
    IF subtracted > 0 THEN
      UPDATE campaign_funding_applications SET refunded = new_counted
       WHERE collection_id = p_collection_id;
      UPDATE campaigns
         SET raised_amount = GREATEST(raised_amount - subtracted, 0), updated_at = CURRENT_TIMESTAMP
       WHERE id = a_campaign;
    END IF;
  END IF;

  RETURN QUERY SELECT d_org, d_id, COALESCE(prev, 0), p_refunded_total, a_campaign, subtracted, prev IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION apply_donation_partial_refund(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_donation_partial_refund(TEXT, INTEGER) TO adoptafacil_app;

-- Un reembolso total posterior resta solo lo que los parciales no restaron.
CREATE OR REPLACE FUNCTION reverse_campaign_funding(p_collection_id TEXT)
  RETURNS TABLE (organization_id UUID, campaign_id UUID, net INTEGER)
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = public
AS $$
DECLARE
  a_org UUID;
  a_campaign UUID;
  a_remaining INTEGER;
BEGIN
  UPDATE campaign_funding_applications a
     SET reversed_at = CURRENT_TIMESTAMP
   WHERE a.collection_id = p_collection_id
     AND a.reversed_at IS NULL
  RETURNING a.organization_id, a.campaign_id, GREATEST(a.net - a.refunded, 0)
    INTO a_org, a_campaign, a_remaining;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE campaigns
     SET raised_amount = GREATEST(raised_amount - a_remaining, 0), updated_at = CURRENT_TIMESTAMP
   WHERE id = a_campaign;

  RETURN QUERY SELECT a_org, a_campaign, a_remaining;
END;
$$;
REVOKE ALL ON FUNCTION reverse_campaign_funding(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reverse_campaign_funding(TEXT) TO adoptafacil_app;

-- El certificado queda anulado desde el primer reembolso, parcial o total.
CREATE OR REPLACE FUNCTION donation_reversed_at(p_donation_id uuid)
  RETURNS TIMESTAMP(3)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT reversed_at FROM donation_reversals WHERE donation_id = p_donation_id),
    (SELECT first_refunded_at FROM donation_refunds WHERE donation_id = p_donation_id)
  );
$$;
REVOKE ALL ON FUNCTION donation_reversed_at(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION donation_reversed_at(uuid) TO adoptafacil_app;

CREATE OR REPLACE FUNCTION donation_certificate_public(p_code text)
  RETURNS JSONB
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'code', c.code,
    'organizationName', c.payload->>'organizationName',
    'organizationNit', c.payload->>'organizationNit',
    'donorName', CASE WHEN d.anonymous THEN 'Donante anónimo'
                      ELSE mask_person_name(c.payload->>'donorName') END,
    'amount', (c.payload->>'amount')::int,
    'currency', c.payload->>'currency',
    'issuedAt', to_char(c.issued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'contentHash', c.content_hash,
    'revokedAt', CASE WHEN COALESCE(r.reversed_at, rf.first_refunded_at) IS NULL THEN NULL
                      ELSE to_char(COALESCE(r.reversed_at, rf.first_refunded_at) AT TIME ZONE 'UTC',
                                   'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  )
  FROM donation_certificates c
  JOIN donations d ON d.id = c.donation_id
  LEFT JOIN donation_reversals r ON r.donation_id = c.donation_id
  LEFT JOIN donation_refunds rf ON rf.donation_id = c.donation_id
  WHERE c.code = p_code;
$$;
