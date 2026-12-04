-- ============================================================================
-- Campañas: el candado de meta y categoría también cuenta los aportes del café
-- (auditoría run-final, B6).
--
-- Quien compra café con aporte a una campaña le compromete dinero igual que un
-- donante. Hasta ahora el candado solo miraba `raised_amount` (donaciones), así
-- que una campaña con aportes del café y sin donaciones podía bajar su meta o
-- cambiar de categoría.
--
-- `campaign_has_coffee_commitments`: aporte neto comprometido > 0 (pedidos en
-- línea pagados + ventas en persona, los reversos restan). Las filas del café
-- viven en el inquilino del equipo de la plataforma, así que la organización no
-- las ve por RLS: la función es SECURITY DEFINER, devuelve solo un booleano y
-- se ejecuta únicamente con el rol de la app.
-- ============================================================================

CREATE OR REPLACE FUNCTION campaign_has_coffee_commitments(p_campaign_id UUID)
  RETURNS BOOLEAN
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((
    SELECT sum(contribution_total_cop) FROM coffee_orders
    WHERE campaign_id = p_campaign_id AND status = 'paid'
  ), 0) + COALESCE((
    SELECT sum(contribution_total_cop) FROM coffee_physical_sales
    WHERE campaign_id = p_campaign_id
  ), 0) > 0;
$$;

REVOKE ALL ON FUNCTION campaign_has_coffee_commitments(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION campaign_has_coffee_commitments(UUID) TO adoptafacil_app;

CREATE OR REPLACE FUNCTION campaigns_enforce_lock() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF OLD.status IN ('closed', 'cancelled') THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.goal_amount IS DISTINCT FROM OLD.goal_amount
       OR NEW.deadline IS DISTINCT FROM OLD.deadline
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.raised_amount > OLD.raised_amount THEN
      RAISE EXCEPTION 'campaign % is %: it can no longer be modified', OLD.id, OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Solo se consulta el café cuando la edición toca la meta (a la baja) o la
  -- categoría: cada donación actualiza la fila y no debe pagar esa consulta.
  IF (NEW.goal_amount < OLD.goal_amount OR NEW.category IS DISTINCT FROM OLD.category)
     AND (OLD.raised_amount > 0 OR campaign_has_coffee_commitments(OLD.id)) THEN
    IF NEW.goal_amount < OLD.goal_amount THEN
      RAISE EXCEPTION 'campaign % already received money: its goal cannot be lowered', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    RAISE EXCEPTION 'campaign % already received money: its category cannot change', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
