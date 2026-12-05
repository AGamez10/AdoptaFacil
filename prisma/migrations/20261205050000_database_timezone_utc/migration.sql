-- Auditoría run-8 (R6-04, parcial): las fechas de la base son TIMESTAMP sin
-- zona, en UTC. Un DEFAULT now() o un trigger que convierte a TIMESTAMP usa la
-- zona de la SESIÓN; con un Postgres en America/Bogota esas fechas quedarían
-- 5 horas corridas. Se fija UTC para las sesiones nuevas de esta base, y la
-- API comprueba al arrancar que así sea (DatabaseTimezoneCheck).
-- Si el rol que migra no es dueño de la base, se avisa y el chequeo de
-- arranque dice qué ejecutar.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'No se pudo fijar timezone=UTC en la base %: ejecútalo como su dueño.',
      current_database();
END;
$$;
