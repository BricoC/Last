BEGIN;
LOCK TABLE public.listino_generale, public.listini_vari, public.listini_clienti IN SHARE ROW EXCLUSIVE MODE;
CREATE SEQUENCE IF NOT EXISTS last_private.price_list_sync_revision;

CREATE OR REPLACE FUNCTION last_private.assign_price_list_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Keep the revision order aligned with transaction commit order within each stream.
  PERFORM pg_advisory_xact_lock(162842179, hashtext(TG_TABLE_NAME));
  NEW.last_sync_revision := nextval('last_private.price_list_sync_revision');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION last_private.assign_price_list_revision() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.listini_eliminazioni (
  revision bigint PRIMARY KEY,
  table_name text NOT NULL,
  row_id bigint NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS last_price_list_deletions_stream_rev
  ON public.listini_eliminazioni(table_name, revision);
ALTER TABLE public.listini_eliminazioni ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listini_eliminazioni FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.listini_eliminazioni TO authenticated;
DROP POLICY IF EXISTS "Last station gate" ON public.listini_eliminazioni;
CREATE POLICY "Last station gate" ON public.listini_eliminazioni
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.last_require_station_access()))
  WITH CHECK ((SELECT public.last_require_station_access()));
DROP POLICY IF EXISTS "Last station sync" ON public.listini_eliminazioni;
CREATE POLICY "Last station sync" ON public.listini_eliminazioni
  FOR SELECT TO authenticated
  USING ((SELECT public.last_station_is_allowed()));
DROP POLICY IF EXISTS "Last block anonymous access" ON public.listini_eliminazioni;
CREATE POLICY "Last block anonymous access" ON public.listini_eliminazioni
  AS RESTRICTIVE FOR ALL TO anon
  USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION last_private.record_price_list_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  rev bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(162842179, hashtext(TG_TABLE_NAME));
  rev := nextval('last_private.price_list_sync_revision');
  INSERT INTO public.listini_eliminazioni (revision, table_name, row_id)
  VALUES (rev, TG_TABLE_NAME, OLD.id);
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION last_private.record_price_list_deletion() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE stream text;
BEGIN
  FOREACH stream IN ARRAY ARRAY['listino_generale','listini_vari','listini_clienti'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS last_sync_revision bigint', stream);
    EXECUTE format('UPDATE public.%I SET last_sync_revision=nextval(''last_private.price_list_sync_revision'') WHERE last_sync_revision IS NULL', stream);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN last_sync_revision SET NOT NULL', stream);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I(last_sync_revision)', 'last_revision_' || stream, stream);
    EXECUTE format('DROP TRIGGER IF EXISTS last_assign_price_list_revision ON public.%I', stream);
    EXECUTE format('CREATE TRIGGER last_assign_price_list_revision BEFORE INSERT OR UPDATE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION last_private.assign_price_list_revision()', stream);
    EXECUTE format('DROP TRIGGER IF EXISTS last_record_price_list_deletion ON public.%I', stream);
    EXECUTE format('CREATE TRIGGER last_record_price_list_deletion AFTER DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION last_private.record_price_list_deletion()', stream);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
