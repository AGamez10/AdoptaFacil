-- Café vendido por cada fundación: lo que el café le ha dejado a UNA campaña.
--
-- Las filas del café (pedidos, ventas en persona, entregas) viven en el
-- inquilino del equipo de la plataforma, así que la organización dueña de la
-- campaña no las ve por RLS. Esta función SECURITY DEFINER devuelve SOLO
-- totales (bolsas, aporte comprometido y entregado), sin compradores ni
-- montos por pedido, y la ejecuta únicamente el rol de la app. La API la llama
-- después de leer la campaña bajo la RLS de quien consulta (si la campaña no
-- es suya, responde 404 antes de llegar aquí).
--
-- Rollback: DROP FUNCTION coffee_campaign_summary(UUID);

CREATE OR REPLACE FUNCTION coffee_campaign_summary(p_campaign_id UUID)
  RETURNS JSONB
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH sold AS (
    SELECT COALESCE(sum(quantity), 0)::bigint AS bags,
           COALESCE(sum(contribution_total_cop), 0)::bigint AS committed
    FROM coffee_orders
    WHERE campaign_id = p_campaign_id AND status = 'paid'
    UNION ALL
    SELECT COALESCE(sum(quantity), 0)::bigint,
           COALESCE(sum(contribution_total_cop), 0)::bigint
    FROM coffee_physical_sales
    WHERE campaign_id = p_campaign_id
  ),
  delivered AS (
    SELECT COALESCE(sum(amount_cop), 0)::bigint AS amount
    FROM coffee_contribution_deliveries
    WHERE campaign_id = p_campaign_id
  )
  SELECT jsonb_build_object(
    'bagsSold', (SELECT sum(bags) FROM sold),
    'contributionCommittedCop', (SELECT sum(committed) FROM sold),
    'contributionDeliveredCop', (SELECT amount FROM delivered)
  );
$$;

REVOKE ALL ON FUNCTION coffee_campaign_summary(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coffee_campaign_summary(UUID) TO adoptafacil_app;
