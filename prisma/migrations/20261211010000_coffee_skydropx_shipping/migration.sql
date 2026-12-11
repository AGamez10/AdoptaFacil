-- Envíos del café con Skydropx: cotización en el checkout, guía, rastreo.
--
-- Todo vive en `coffee_orders` (misma RLS ENABLE + FORCE + tenant_isolation
-- del equipo de plataforma): no se abre una tabla nueva. Lo que el comprador
-- aceptó al pagar (código postal, paquetería y servicio cotizados) queda
-- congelado por el trigger, igual que la dirección y los montos. Lo que llega
-- después (guía, estado, eventos) sí cambia.

ALTER TABLE "coffee_orders"
  ADD COLUMN "shipping_postal_code" TEXT,
  ADD COLUMN "shipping_carrier" TEXT,
  ADD COLUMN "shipping_service" TEXT,
  ADD COLUMN "shipping_days" INTEGER,
  ADD COLUMN "shipping_rate_id" TEXT,
  ADD COLUMN "shipment_status" TEXT,
  ADD COLUMN "skydropx_shipment_id" TEXT,
  ADD COLUMN "tracking_number" TEXT,
  ADD COLUMN "tracking_carrier" TEXT,
  ADD COLUMN "label_url" TEXT,
  ADD COLUMN "shipment_events" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "shipment_error" TEXT,
  ADD COLUMN "shipment_synced_at" TIMESTAMP(3),
  ADD COLUMN "delivered_at" TIMESTAMP(3);

ALTER TABLE "coffee_orders" ADD CONSTRAINT "coffee_orders_shipping_check"
  CHECK (("shipping_postal_code" IS NULL OR "shipping_postal_code" ~ '^[0-9]{6}$')
     AND ("shipping_carrier" IS NULL OR char_length("shipping_carrier") BETWEEN 1 AND 60)
     AND ("shipping_service" IS NULL OR char_length("shipping_service") BETWEEN 1 AND 120)
     AND ("shipping_days" IS NULL OR "shipping_days" BETWEEN 0 AND 60)
     AND ("shipping_rate_id" IS NULL OR char_length("shipping_rate_id") BETWEEN 1 AND 120)
     AND ("shipment_status" IS NULL OR "shipment_status" IN (
           'label_pending', 'label_failed', 'label_created', 'picked_up', 'in_transit',
           'last_mile', 'delivery_attempt', 'delivered', 'exception', 'cancelled'))
     AND ("tracking_number" IS NULL OR char_length("tracking_number") BETWEEN 1 AND 80)
     AND ("tracking_carrier" IS NULL OR char_length("tracking_carrier") BETWEEN 1 AND 60)
     AND ("label_url" IS NULL OR "label_url" ~ '^https://')
     AND jsonb_typeof("shipment_events") = 'array'
     AND ("shipment_error" IS NULL OR char_length("shipment_error") <= 500));

CREATE UNIQUE INDEX "coffee_orders_skydropx_shipment_id_key"
  ON "coffee_orders"("skydropx_shipment_id") WHERE "skydropx_shipment_id" IS NOT NULL;
CREATE INDEX "coffee_orders_tracking_number_idx"
  ON "coffee_orders"("tracking_number") WHERE "tracking_number" IS NOT NULL;

-- Lo cotizado al pagar es parte de lo que el comprador aceptó: inmutable.
CREATE OR REPLACE FUNCTION coffee_orders_guard()
  RETURNS TRIGGER
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."lot_id" IS DISTINCT FROM OLD."lot_id"
     OR NEW."reference" IS DISTINCT FROM OLD."reference"
     OR NEW."quantity" IS DISTINCT FROM OLD."quantity"
     OR NEW."unit_price_cop" IS DISTINCT FROM OLD."unit_price_cop"
     OR NEW."shipping_fee_cop" IS DISTINCT FROM OLD."shipping_fee_cop"
     OR NEW."total_cop" IS DISTINCT FROM OLD."total_cop"
     OR NEW."contribution_per_unit_cop" IS DISTINCT FROM OLD."contribution_per_unit_cop"
     OR NEW."contribution_total_cop" IS DISTINCT FROM OLD."contribution_total_cop"
     OR NEW."campaign_id" IS DISTINCT FROM OLD."campaign_id"
     OR NEW."campaign_title" IS DISTINCT FROM OLD."campaign_title"
     OR NEW."campaign_org_name" IS DISTINCT FROM OLD."campaign_org_name"
     OR NEW."buyer_name" IS DISTINCT FROM OLD."buyer_name"
     OR NEW."buyer_email" IS DISTINCT FROM OLD."buyer_email"
     OR NEW."buyer_phone" IS DISTINCT FROM OLD."buyer_phone"
     OR NEW."shipping_address" IS DISTINCT FROM OLD."shipping_address"
     OR NEW."shipping_city" IS DISTINCT FROM OLD."shipping_city"
     OR NEW."shipping_department" IS DISTINCT FROM OLD."shipping_department"
     OR NEW."shipping_postal_code" IS DISTINCT FROM OLD."shipping_postal_code"
     OR NEW."shipping_carrier" IS DISTINCT FROM OLD."shipping_carrier"
     OR NEW."shipping_service" IS DISTINCT FROM OLD."shipping_service"
     OR NEW."shipping_days" IS DISTINCT FROM OLD."shipping_days"
     OR NEW."shipping_rate_id" IS DISTINCT FROM OLD."shipping_rate_id"
     OR NEW."privacy_accepted_at" IS DISTINCT FROM OLD."privacy_accepted_at"
     OR NEW."reserved_until" IS DISTINCT FROM OLD."reserved_until" THEN
    RAISE EXCEPTION 'coffee_orders: what the buyer accepted is immutable';
  END IF;
  -- Una guía comprada no se reemplaza por otra (evita pagar dos guías).
  IF OLD."skydropx_shipment_id" IS NOT NULL
     AND NEW."skydropx_shipment_id" IS DISTINCT FROM OLD."skydropx_shipment_id" THEN
    RAISE EXCEPTION 'coffee_orders: the shipment label is already bought';
  END IF;
  RETURN NEW;
END;
$$;

-- Dueño (equipo) de un pedido por su número de guía (webhook de Skydropx).
CREATE OR REPLACE FUNCTION coffee_order_owner_by_tracking(p_tracking TEXT)
  RETURNS TABLE (organization_id UUID, reference TEXT)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT o.organization_id, o.reference FROM coffee_orders o
  WHERE p_tracking ~ '^[A-Za-z0-9-]{4,80}$' AND o.tracking_number = p_tracking
  LIMIT 1;
$$;

-- Estado público de un pedido: ahora con el envío (sin datos del comprador ni
-- la guía en PDF, que lleva su dirección).
CREATE OR REPLACE FUNCTION coffee_public_order(p_reference TEXT)
  RETURNS JSONB
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'reference', o.reference,
    'status', CASE WHEN o.status = 'pending' AND o.reserved_until <= now()
                   THEN 'expired' ELSE o.status END,
    'productName', p.name,
    'lotCode', l.lot_code,
    'quantity', o.quantity,
    'totalCop', o.total_cop,
    'shippingFeeCop', o.shipping_fee_cop,
    'campaignTitle', o.campaign_title,
    'organizationName', o.campaign_org_name,
    'contributionTotalCop', o.contribution_total_cop,
    'shipping', CASE WHEN o.status = 'paid' THEN jsonb_build_object(
      'carrier', COALESCE(o.tracking_carrier, o.shipping_carrier),
      'service', o.shipping_service,
      'estimatedDays', o.shipping_days,
      'status', CASE WHEN o.shipment_status = 'label_failed' THEN 'label_pending'
                     ELSE o.shipment_status END,
      'trackingNumber', o.tracking_number,
      'events', o.shipment_events,
      'shippedAt', to_char(o.shipped_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'deliveredAt', to_char(o.delivered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'syncedAt', to_char(o.shipment_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) ELSE NULL END
  )
  FROM coffee_orders o
  JOIN coffee_lots l ON l.id = o.lot_id
  JOIN coffee_products p ON p.id = l.product_id
  WHERE p_reference ~ '^cafe-[a-hjkmnp-z2-9]{24}$' AND o.reference = p_reference;
$$;

REVOKE ALL ON FUNCTION coffee_order_owner_by_tracking(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION coffee_public_order(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coffee_order_owner_by_tracking(TEXT) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION coffee_public_order(TEXT) TO adoptafacil_app;
