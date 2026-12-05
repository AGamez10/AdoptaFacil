-- Auditoría run-5 H3 (evasión de AF-N01): una organización en Formalizada
-- bajaba a "En proceso", cambiaba NIT, razón social y nombre, y volvía sola a
-- Formalizada con el RUT y la Cámara aprobados para la identidad ANTERIOR.
--
-- Ahora la base anota cuándo cambió la identidad legal, y la API solo cuenta
-- como vigentes para subir de estado los documentos aprobados después de ese
-- momento: con un NIT nuevo, la plataforma tiene que aprobar papeles nuevos.
-- Lo fija un trigger, así ninguna escritura (API, SQL manual) lo esquiva.

ALTER TABLE "organization_profiles" ADD COLUMN "legal_identity_changed_at" TIMESTAMP(3);

CREATE OR REPLACE FUNCTION organization_profiles_legal_identity_changed()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.nit IS DISTINCT FROM OLD.nit OR NEW.legal_name IS DISTINCT FROM OLD.legal_name THEN
    NEW.legal_identity_changed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organization_profiles_legal_identity_changed
  BEFORE UPDATE OF nit, legal_name ON organization_profiles
  FOR EACH ROW EXECUTE FUNCTION organization_profiles_legal_identity_changed();

-- El nombre vive en `organizations`; el sello, en el perfil (con RLS):
-- SECURITY DEFINER para escribirlo aunque quien renombra no tenga el contexto.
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
       SET legal_identity_changed_at = clock_timestamp()
     WHERE organization_id = NEW.id;
    PERFORM set_config('app.current_org_id', COALESCE(v_prev, ''), true);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER organizations_legal_identity_changed
  AFTER UPDATE OF name ON organizations
  FOR EACH ROW EXECUTE FUNCTION organizations_legal_identity_changed();

REVOKE ALL ON FUNCTION organization_profiles_legal_identity_changed() FROM PUBLIC;
REVOKE ALL ON FUNCTION organizations_legal_identity_changed() FROM PUBLIC;
