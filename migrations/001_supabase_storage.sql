CREATE TABLE IF NOT EXISTS public.dofeta_records (
  collection text NOT NULL CHECK (collection IN ('projects', 'products', 'reports', 'bans', 'users', 'settings')),
  record_id text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (collection, record_id)
);

CREATE INDEX IF NOT EXISTS dofeta_records_collection_idx
  ON public.dofeta_records (collection);

ALTER TABLE public.dofeta_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dofeta_records FROM anon, authenticated;
GRANT ALL ON TABLE public.dofeta_records TO service_role;

CREATE OR REPLACE FUNCTION public.notify_dofeta_record_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  change_collection text;
  change_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    change_collection := OLD.collection;
    change_id := OLD.record_id;
  ELSE
    change_collection := NEW.collection;
    change_id := NEW.record_id;
  END IF;

  PERFORM pg_notify(
    'dofeta_records_changed',
    json_build_object('collection', change_collection, 'recordId', change_id)::text
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dofeta_records_changed_trigger ON public.dofeta_records;
CREATE TRIGGER dofeta_records_changed_trigger
AFTER INSERT OR UPDATE OR DELETE ON public.dofeta_records
FOR EACH ROW EXECUTE FUNCTION public.notify_dofeta_record_change();
