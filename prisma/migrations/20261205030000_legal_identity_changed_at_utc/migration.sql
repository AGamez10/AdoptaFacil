-- Auditoría run-6 R6-04: `legal_identity_changed_at` es TIMESTAMP sin zona,
-- como todas las fechas que escribe Prisma (siempre en UTC). `clock_timestamp()`
-- convertido a TIMESTAMP usa la zona de la sesión: con Postgres en otra zona
-- (America/Bogota, UTC-5) el sello quedaba 5 horas ANTES del cambio real, y los
-- documentos aprobados para la identidad anterior volvían a contar (H3).
-- Se fija explícitamente en UTC, igual que lo que escribe la API.

CREATE OR REPLACE FUNCTION organization_profiles_legal_identity_changed()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.nit IS DISTINCT FROM OLD.nit OR NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN
    NEW.legal_identity_changed_at := clock_timestamp() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION organizations_legal_identity_changed()
  RETURNS TRIGGER
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev TEXT;
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    -- organization_profiles tiene FORCE RLS: se escribe en el contexto de esa
    -- organización y luego se devuelve el que tenía quien llamó.
    v_prev := current_setting('app.current_org_id', true);
    PERFORM set_config('app.current_org_id', NEW.id::text, true);
    UPDATE organization_profiles
       SET legal_identity_changed_at = clock_timestamp() AT TIME ZONE 'UTC'
     WHERE organization_id = NEW.id;
    PERFORM set_config('app.current_org_id', COALESCE(v_prev, ''), true);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION organization_profiles_legal_identity_changed() FROM PUBLIC;
REVOKE ALL ON FUNCTION organizations_legal_identity_changed() FROM PUBLIC;
