-- ============================================================================
-- Contratos de adopción: una firma nunca borra otra (auditoría run-final, B14).
--
-- La API arma el arreglo `signers` completo a partir de una copia leída antes
-- (y entre medio normaliza la imagen y la guarda). Si otra firma se registró en
-- ese lapso, el UPDATE sobrescribía el arreglo y esa firma desaparecía.
--
-- Ahora la escritura exige que toda firma ya registrada en la fila siga igual
-- en el arreglo nuevo. Si no, no toca nada (0 filas) y la API responde 409 para
-- que se reintente. Con READ COMMITTED, Postgres vuelve a evaluar el WHERE sobre
-- la versión más reciente de la fila, así que dos escrituras simultáneas no se
-- pisan. Misma firma y mismos permisos que antes.
-- ============================================================================
CREATE OR REPLACE FUNCTION adoption_contract_apply_signatures(
  p_contract_id UUID,
  p_user_id UUID,
  p_signers JSONB,
  p_seal BOOLEAN,
  p_content_hash TEXT
)
  RETURNS SETOF "adoption_contracts"
  LANGUAGE sql
  VOLATILE
  SECURITY DEFINER
  SET search_path = public
AS $$
  UPDATE "adoption_contracts"
  SET "signers" = p_signers,
      "status" = CASE WHEN p_seal THEN 'signed' ELSE "status" END,
      "content_hash" = CASE WHEN p_seal THEN p_content_hash ELSE "content_hash" END,
      "signed_at" = CASE WHEN p_seal THEN CURRENT_TIMESTAMP ELSE "signed_at" END,
      "updated_at" = CURRENT_TIMESTAMP
  WHERE "id" = p_contract_id
    AND "status" IN ('draft', 'pending_signatures')
    AND "signers" @> jsonb_build_array(jsonb_build_object('userId', p_user_id::text))
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements("signers") AS cur
      WHERE cur ->> 'signedAt' IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(p_signers) AS nxt
          WHERE nxt ->> 'id' = cur ->> 'id'
            AND nxt ->> 'signedAt' = cur ->> 'signedAt'
            AND nxt ->> 'signatureId' IS NOT DISTINCT FROM cur ->> 'signatureId'
        )
    )
  RETURNING *;
$$;

REVOKE ALL ON FUNCTION adoption_contract_apply_signatures(UUID, UUID, JSONB, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adoption_contract_apply_signatures(UUID, UUID, JSONB, BOOLEAN, TEXT) TO adoptafacil_app;
