-- Last | Tabella unica classifica giochi Arcade / Easter Egg (multi-gioco)
-- Eseguire come proprietario dello schema dal SQL Editor di Supabase.
BEGIN;

CREATE TABLE IF NOT EXISTS public.arcade_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id text NOT NULL CHECK (char_length(trim(game_id)) BETWEEN 1 AND 40),
  player_id uuid DEFAULT auth.uid(),
  player_name text NOT NULL CHECK (char_length(trim(player_name)) BETWEEN 1 AND 10),
  score bigint NOT NULL CHECK (score >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indice composito per classifiche Top N istantanee per qualsiasi gioco
CREATE INDEX IF NOT EXISTS idx_arcade_scores_leaderboard
  ON public.arcade_scores (game_id, score DESC, created_at ASC);

ALTER TABLE public.arcade_scores ENABLE ROW LEVEL SECURITY;

-- Pulizia policy preesistenti per idempotenza
DROP POLICY IF EXISTS "Last block anonymous access" ON public.arcade_scores;
DROP POLICY IF EXISTS "Last station gate" ON public.arcade_scores;
DROP POLICY IF EXISTS "Arcade scores read" ON public.arcade_scores;
DROP POLICY IF EXISTS "Arcade scores insert" ON public.arcade_scores;

-- Revoca privilegi ampi e concedi solo SELECT e INSERT agli utenti autenticati
REVOKE ALL ON TABLE public.arcade_scores FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.arcade_scores TO authenticated;

-- Blocco esplicito accesso anonimo
CREATE POLICY "Last block anonymous access"
  ON public.arcade_scores
  AS RESTRICTIVE
  FOR ALL
  TO anon
  USING (false)
  WITH CHECK (false);

-- Verifica postazione Last autorizzata (se la funzione esiste nel progetto)
DO $$
BEGIN
  IF to_regprocedure('public.last_require_station_access()') IS NOT NULL
     AND to_regprocedure('public.last_station_is_allowed()') IS NOT NULL THEN
    EXECUTE 'CREATE POLICY "Last station gate"
      ON public.arcade_scores
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING ((SELECT public.last_require_station_access()))
      WITH CHECK ((SELECT public.last_require_station_access()))';

    EXECUTE 'CREATE POLICY "Arcade scores read"
      ON public.arcade_scores
      FOR SELECT
      TO authenticated
      USING ((SELECT public.last_station_is_allowed()))';

    EXECUTE 'CREATE POLICY "Arcade scores insert"
      ON public.arcade_scores
      FOR INSERT
      TO authenticated
      WITH CHECK ((SELECT public.last_station_is_allowed()) AND player_id = auth.uid())';
  ELSE
    EXECUTE 'CREATE POLICY "Arcade scores read"
      ON public.arcade_scores
      FOR SELECT
      TO authenticated
      USING (true)';

    EXECUTE 'CREATE POLICY "Arcade scores insert"
      ON public.arcade_scores
      FOR INSERT
      TO authenticated
      WITH CHECK (player_id = auth.uid())';
  END IF;
END $$;

COMMIT;
