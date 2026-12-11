-- Webhook de Skydropx Colombia: el aviso trae el id del recurso (envío), no
-- siempre el número de guía. Dueño (equipo) de un pedido por el id del envío.
CREATE OR REPLACE FUNCTION coffee_order_owner_by_shipment(p_shipment_id TEXT)
  RETURNS TABLE (organization_id UUID, reference TEXT)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT o.organization_id, o.reference FROM coffee_orders o
  WHERE p_shipment_id ~ '^[A-Za-z0-9-]{4,80}$' AND o.skydropx_shipment_id = p_shipment_id
  LIMIT 1;
$$;

-- Envíos en curso (sin entregar ni cancelar), para releerlos cuando un aviso
-- no se puede atar a un pedido. Solo ids, nunca datos del comprador.
CREATE OR REPLACE FUNCTION coffee_open_shipments(p_limit INTEGER)
  RETURNS TABLE (organization_id UUID, reference TEXT)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT o.organization_id, o.reference FROM coffee_orders o
  WHERE o.skydropx_shipment_id IS NOT NULL
    AND o.status = 'paid'
    AND (o.shipment_status IS NULL OR o.shipment_status NOT IN ('delivered', 'cancelled'))
  ORDER BY o.shipment_synced_at ASC NULLS FIRST
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
$$;

REVOKE ALL ON FUNCTION coffee_order_owner_by_shipment(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION coffee_open_shipments(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coffee_order_owner_by_shipment(TEXT) TO adoptafacil_app;
GRANT EXECUTE ON FUNCTION coffee_open_shipments(INTEGER) TO adoptafacil_app;
