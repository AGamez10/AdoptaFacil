-- Auditoría run-final B3 y seguimiento de M3: lo que volvió al donante no
-- cuenta como ingreso en ninguna cifra pública ni en el resumen de la
-- plataforma.
--
-- * ledger_movements (libro de transparencia, de la organización y público):
--   una donación reversada (reembolso total o contracargo) aparece ANULADA,
--   con la fecha y el motivo de la pasarela, y por eso sale de todos los
--   totales que ya excluyen lo anulado. Una con reembolso parcial cuenta solo
--   lo que quedó.
-- * public_national_transparency: lo mismo en el consolidado nacional.
-- * platform_financial_summary: resta lo reembolsado en parte.

CREATE OR REPLACE VIEW ledger_movements WITH (security_invoker = true) AS
  SELECT
    e.id,
    e.organization_id,
    'manual'::text AS source,
    e.kind,
    e.category,
    e.occurred_on,
    e.amount_cop,
    e.concept,
    e.counterparty,
    (e.support_storage_ref IS NOT NULL) AS has_support,
    e.support_filename,
    e.created_at,
    e.voided_at,
    e.void_reason
  FROM ledger_entries e
  UNION ALL
  SELECT
    r.id,
    d.organization_id,
    'online_donation'::text AS source,
    'income'::text AS kind,
    'donacion_dinero'::text AS category,
    ((r.issued_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Bogota')::date AS occurred_on,
    GREATEST(d.intended_amount - COALESCE(rf.refunded_amount, 0), 0)::bigint AS amount_cop,
    CASE WHEN d.concept_kind = 'campaign' AND c.title IS NOT NULL
         THEN left('Donación en línea · ' || c.title, 140)
         ELSE 'Donación en línea' END AS concept,
    NULL::text AS counterparty,
    true AS has_support,
    NULL::text AS support_filename,
    r.issued_at AS created_at,
    rv.reversed_at AS voided_at,
    CASE WHEN rv.reversed_at IS NULL THEN NULL
         ELSE 'Reversada en la pasarela (' || rv.reason || ')' END AS void_reason
  FROM donations d
  JOIN donation_receipts r ON r.donation_id = d.id
  LEFT JOIN campaigns c ON d.concept_kind = 'campaign' AND c.id = d.concept_id
  LEFT JOIN donation_reversals rv ON rv.donation_id = d.id
  LEFT JOIN donation_refunds rf ON rf.donation_id = d.id
  WHERE d.status = 'approved';

GRANT SELECT ON ledger_movements TO adoptafacil_app;

CREATE OR REPLACE FUNCTION public_national_transparency()
  RETURNS JSONB
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH orgs AS (
    SELECT o.id, NULLIF(btrim(p.location ->> 'department'), '') AS department
    FROM organizations o
    LEFT JOIN organization_profiles p ON p.organization_id = o.id
    WHERE o.status = 'approved'
  ),
  mv AS (
    SELECT m.organization_id, m.source, m.kind, m.category, m.occurred_on, m.amount_cop
    FROM ledger_movements m
    JOIN orgs ON orgs.id = m.organization_id
    WHERE m.voided_at IS NULL
  ),
  today AS (
    SELECT date_trunc('month', (now() AT TIME ZONE 'America/Bogota'))::date AS month_start
  ),
  months AS (
    SELECT (SELECT month_start FROM today) - make_interval(months => g) AS month_start
    FROM generate_series(0, 11) AS g
  ),
  online AS (
    SELECT d.concept_kind,
           GREATEST(d.intended_amount - COALESCE(rf.refunded_amount, 0), 0)::bigint AS amount_cop
    FROM donations d
    JOIN donation_receipts r ON r.donation_id = d.id
    JOIN orgs ON orgs.id = d.organization_id
    LEFT JOIN donation_refunds rf ON rf.donation_id = d.id
    WHERE d.status = 'approved'
      AND NOT EXISTS (SELECT 1 FROM donation_reversals rv WHERE rv.donation_id = d.id)
  )
  SELECT jsonb_build_object(
    'generatedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'organizations', jsonb_build_object(
      'approved', (SELECT count(*) FROM orgs),
      'reporting', (SELECT count(DISTINCT organization_id) FROM mv)
    ),
    'totals', (
      SELECT jsonb_build_object(
        'incomeCop', COALESCE(sum(amount_cop) FILTER (WHERE kind = 'income'), 0),
        'expenseCop', COALESCE(sum(amount_cop) FILTER (WHERE kind = 'expense'), 0),
        'movementCount', count(*),
        'onlineDonationsCop', COALESCE(sum(amount_cop) FILTER (WHERE source = 'online_donation'), 0),
        'onlineDonationsCount', count(*) FILTER (WHERE source = 'online_donation')
      )
      FROM mv
    ),
    'thisMonth', (
      SELECT jsonb_build_object(
        'month', to_char((SELECT month_start FROM today), 'YYYY-MM'),
        'incomeCop', COALESCE(sum(amount_cop) FILTER (WHERE kind = 'income'), 0),
        'expenseCop', COALESCE(sum(amount_cop) FILTER (WHERE kind = 'expense'), 0),
        'movementCount', count(*),
        'onlineDonationsCount', count(*) FILTER (WHERE source = 'online_donation')
      )
      FROM mv
      WHERE mv.occurred_on >= (SELECT month_start FROM today)
    ),
    'months', (
      SELECT jsonb_agg(jsonb_build_object(
        'month', to_char(x.month_start, 'YYYY-MM'),
        'incomeCop', x.income,
        'expenseCop', x.expense
      ) ORDER BY x.month_start)
      FROM (
        SELECT months.month_start,
               COALESCE(sum(mv.amount_cop) FILTER (WHERE mv.kind = 'income'), 0) AS income,
               COALESCE(sum(mv.amount_cop) FILTER (WHERE mv.kind = 'expense'), 0) AS expense
        FROM months
        LEFT JOIN mv ON date_trunc('month', mv.occurred_on)::date = months.month_start::date
        GROUP BY months.month_start
      ) x
    ),
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'kind', c.kind, 'category', c.category, 'amountCop', c.total
      ) ORDER BY c.kind, c.total DESC, c.category)
      FROM (SELECT kind, category, sum(amount_cop) AS total FROM mv GROUP BY kind, category) c
    ), '[]'::jsonb),
    'donationDestinations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'destination', o.concept_kind, 'amountCop', o.total, 'count', o.n
      ) ORDER BY o.total DESC, o.concept_kind)
      FROM (SELECT concept_kind, sum(amount_cop) AS total, count(*) AS n FROM online GROUP BY concept_kind) o
    ), '[]'::jsonb),
    'departments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'department', d.department, 'organizations', d.orgs,
        'incomeCop', d.income, 'expenseCop', d.expense
      ) ORDER BY d.income DESC, d.orgs DESC, d.department NULLS LAST)
      FROM (
        SELECT orgs.department,
               count(DISTINCT orgs.id) AS orgs,
               COALESCE(sum(mv.amount_cop) FILTER (WHERE mv.kind = 'income'), 0) AS income,
               COALESCE(sum(mv.amount_cop) FILTER (WHERE mv.kind = 'expense'), 0) AS expense
        FROM orgs
        LEFT JOIN mv ON mv.organization_id = orgs.id
        GROUP BY orgs.department
      ) d
    ), '[]'::jsonb),
    'animals', jsonb_build_object(
      'inAdoption', (
        SELECT count(*) FROM animals a JOIN orgs ON orgs.id = a.organization_id
        WHERE a.is_active = TRUE AND a.status IN ('available', 'in_process')
      ),
      'adopted', (
        SELECT count(*) FROM animals a JOIN orgs ON orgs.id = a.organization_id
        WHERE a.status = 'adopted'
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public_national_transparency() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_national_transparency() TO adoptafacil_app;

DROP FUNCTION IF EXISTS platform_financial_summary();
CREATE FUNCTION platform_financial_summary()
  RETURNS TABLE(
    gross_total NUMERIC,
    gateway_fee_total NUMERIC,
    net_total NUMERIC
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT
    COALESCE(SUM(GREATEST((d.breakdown->>'gross')::numeric - COALESCE(rf.refunded_amount, 0), 0)), 0) AS gross_total,
    COALESCE(
      SUM((d.breakdown->>'gatewayFee')::numeric + (d.breakdown->>'gatewayIva')::numeric),
      0
    ) AS gateway_fee_total,
    COALESCE(SUM(GREATEST((d.breakdown->>'net')::numeric - COALESCE(rf.refunded_amount, 0), 0)), 0) AS net_total
  FROM "donations" d
  LEFT JOIN "donation_refunds" rf ON rf.donation_id = d.id
  WHERE d.status = 'approved'
    AND NOT EXISTS (SELECT 1 FROM "donation_reversals" r WHERE r.donation_id = d.id);
$$;

REVOKE ALL ON FUNCTION platform_financial_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_financial_summary() TO adoptafacil_app;
