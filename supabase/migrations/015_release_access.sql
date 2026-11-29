-- Supersedes the grants in 004. Does not require 009-013 to have run.
-- Run once as the application schema owner, in the maintenance window.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  pol text;
BEGIN
  IF to_regclass('public.fuel_entries') IS NOT NULL THEN
    ALTER TABLE public.fuel_entries ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.fuel_entries FROM PUBLIC,anon,authenticated;
    FOR pol IN SELECT polname FROM pg_policy WHERE polrelid='public.fuel_entries'::regclass LOOP
      IF pol NOT IN ('fuel_admin_only','fuel_entries_admin_all','fuel_entries_driver_select',
                     'fuel_entries_driver_insert','fuel_entries_driver_update_pending') THEN
        RAISE EXCEPTION 'Unreviewed fuel_entries policy %. No changes applied.',pol;
      END IF;
      EXECUTE format('DROP POLICY %I ON public.fuel_entries',pol);
    END LOOP;
  END IF;
  IF to_regprocedure('public.guard_driver_fuel_pending_update()') IS NOT NULL THEN
    ALTER FUNCTION public.guard_driver_fuel_pending_update() SET search_path = pg_catalog, public;
    REVOKE ALL ON FUNCTION public.guard_driver_fuel_pending_update() FROM PUBLIC,anon,authenticated;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.profiles'::regclass
      AND attname='preferred_language' AND NOT attisdropped) THEN
    ALTER TABLE public.profiles ADD COLUMN preferred_language text NOT NULL DEFAULT 'pl'
      CHECK (preferred_language IN ('pl','ru'));
    UPDATE public.profiles p SET preferred_language='ru' FROM auth.users u
      WHERE p.id=u.id AND u.raw_user_meta_data->>'preferred_language'='ru';
  END IF;
END $$;

-- No delete, merge or inferred assignment of legacy records. Constraints
-- abort the transaction on conflicting data; the owner resolves it separately.
ALTER TABLE public.drivers ADD COLUMN app_driver_id text;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_ws_id_unique UNIQUE (workspace_id, id);
ALTER TABLE public.drivers
  ADD CONSTRAINT drivers_profile_ws_fk FOREIGN KEY (workspace_id, profile_id)
    REFERENCES public.profiles (workspace_id, id),
  ADD CONSTRAINT drivers_app_binding_check CHECK (app_driver_id IS NULL OR
    (app_driver_id IN ('zenia','rafal') AND workspace_id IS NOT NULL AND profile_id IS NOT NULL));
CREATE UNIQUE INDEX drivers_active_profile_unique ON public.drivers (workspace_id, profile_id)
  WHERE active IS TRUE AND profile_id IS NOT NULL;
CREATE UNIQUE INDEX drivers_active_key_unique ON public.drivers (workspace_id, app_driver_id)
  WHERE active IS TRUE AND app_driver_id IS NOT NULL;

-- The only verified legacy mapping. The role of Logistyk is never rewritten.
-- No match: leave all rows unbound. Ambiguous Auth email: do not select one.
UPDATE public.drivers AS d SET app_driver_id = 'zenia'
FROM public.profiles AS p JOIN auth.users AS u ON u.id = p.id
WHERE d.profile_id = p.id AND d.workspace_id = p.workspace_id AND d.active IS TRUE
  AND d.name = 'Yevhenii' AND p.name = d.name AND p.role = 'driver'
  AND u.email = 'kier01@papitrans.local' AND p.email = u.email
  AND (SELECT count(*) FROM auth.users WHERE email = 'kier01@papitrans.local') = 1;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE email='kier01@papitrans.local') AND NOT EXISTS (
    SELECT 1 FROM public.drivers d JOIN auth.users u ON u.id=d.profile_id
    WHERE d.app_driver_id='zenia' AND u.email='kier01@papitrans.local'
  ) THEN
    RAISE EXCEPTION 'Known driver login has no exact verified binding; review without guessing. No changes applied.';
  END IF;
END $$;

-- Existing untagged JSON notes and NULL-recipient history remain admin only.
ALTER TABLE public.notifications_log ADD COLUMN IF NOT EXISTS recipient_profile_id uuid;
ALTER TABLE public.notifications_log ADD COLUMN IF NOT EXISTS url text;
ALTER TABLE public.notifications_log
  ADD CONSTRAINT notification_recipient_ws_fk FOREIGN KEY (workspace_id, recipient_profile_id)
    REFERENCES public.profiles (workspace_id,id),
  ADD CONSTRAINT notification_recipient_ws_check CHECK (recipient_profile_id IS NULL OR workspace_id IS NOT NULL);
CREATE INDEX notifications_recipient_created ON public.notifications_log
  (workspace_id, recipient_profile_id, created_at DESC) WHERE recipient_profile_id IS NOT NULL;

-- Legacy endpoints were mutable from the browser. Preserve them but never
-- deliver to them or transfer them to a new owner. A device gets a fresh endpoint.
ALTER TABLE public.push_subscriptions ADD COLUMN ownership_verified boolean NOT NULL DEFAULT false;
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_verified_owner_check
  CHECK (NOT ownership_verified OR (workspace_id IS NOT NULL AND user_id IS NOT NULL));
CREATE INDEX push_verified_by_owner ON public.push_subscriptions (workspace_id,user_id)
  WHERE ownership_verified;
-- Validate the arbiter on the actual catalog, including installations with a
-- differently named index. EXPLAIN without ANALYZE never inserts a row.
DO $$
BEGIN
  EXECUTE $plan$EXPLAIN INSERT INTO public.push_subscriptions (subscription,user_name)
    VALUES ('{}','') ON CONFLICT ((subscription->>'endpoint')) DO NOTHING$plan$;
EXCEPTION WHEN invalid_column_reference THEN
  CREATE UNIQUE INDEX push_owned_endpoint_unique ON public.push_subscriptions ((subscription->>'endpoint'));
END $$;

CREATE OR REPLACE FUNCTION public.get_user_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN role = 'driver' AND name = 'Logistyk' THEN 'logistyk' ELSE role END
  FROM public.profiles WHERE id = auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.get_user_workspace() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT workspace_id FROM public.profiles WHERE id = auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.get_driver_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.id FROM public.drivers AS d JOIN public.profiles AS p
    ON p.id = d.profile_id AND p.workspace_id = d.workspace_id
  WHERE p.id = auth.uid() AND p.role = 'driver' AND p.name <> 'Logistyk'
    AND d.active IS TRUE AND d.app_driver_id IN ('zenia','rafal')
$$;

-- Rebuild the application policies from the expected contract. Unknown
-- policies are NOT silently discarded: permissive policies combine with OR.
DROP POLICY IF EXISTS "Publiczny dostep" ON public.workspaces;
DO $$
DECLARE
  item record;
  policy_name text;
  admin_filter text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('workspaces','workspaces_admin','id'), ('drivers','drivers_admin','workspace_id'),
    ('driver_days','driver_days_admin','workspace_id'), ('payrolls','payrolls_admin','workspace_id'),
    ('invoices','invoices_admin_only','workspace_id'), ('other_costs','costs_admin_only','workspace_id'),
    ('notes','notes_admin_only','workspace_id'), ('settings','settings_admin_only','workspace_id'),
    ('month_locks','locks_admin_only','workspace_id'),
    ('notifications_log','notifications_admin','workspace_id'),
    ('audit_log','audit_admin_only','workspace_id'), ('profiles','profiles_select','workspace_id'),
    ('push_subscriptions','push_own','workspace_id')
  ) AS x(tbl,main_policy,scope_col)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', item.tbl);
    FOR policy_name IN SELECT polname FROM pg_policy
      WHERE polrelid = format('public.%I',item.tbl)::regclass
    LOOP
      IF policy_name <> item.main_policy AND NOT (
        (item.tbl = 'drivers' AND policy_name = 'drivers_self_select') OR
        (item.tbl = 'driver_days' AND policy_name = 'driver_days_driver_select') OR
        (item.tbl = 'payrolls' AND policy_name = 'payrolls_driver_select')
      ) THEN
        RAISE EXCEPTION 'Unreviewed policy %.%; no changes applied.',item.tbl,policy_name;
      END IF;
      EXECUTE format('DROP POLICY %I ON public.%I',policy_name,item.tbl);
    END LOOP;
    admin_filter := format('public.get_user_role() = ''admin'' AND %I = public.get_user_workspace()',item.scope_col);
    IF item.tbl = 'profiles' THEN
      EXECUTE format('CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid() OR (%s))',admin_filter);
    ELSIF item.tbl = 'audit_log' THEN
      EXECUTE format('CREATE POLICY audit_admin_only ON public.audit_log FOR SELECT TO authenticated USING (%s)',admin_filter);
    ELSIF item.tbl <> 'push_subscriptions' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
        item.main_policy,item.tbl,admin_filter,admin_filter);
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated',item.tbl);
  END LOOP;
END $$;

CREATE POLICY drivers_self_select ON public.drivers FOR SELECT TO authenticated
  USING (workspace_id = public.get_user_workspace() AND id = public.get_driver_id());
CREATE POLICY payrolls_driver_select ON public.payrolls FOR SELECT TO authenticated
  USING (workspace_id = public.get_user_workspace() AND driver_id = public.get_driver_id());
CREATE POLICY driver_days_driver_select ON public.driver_days FOR SELECT TO authenticated
  USING (workspace_id = public.get_user_workspace() AND driver_id = public.get_driver_id());

GRANT SELECT ON public.workspaces,public.profiles,public.drivers,public.audit_log TO authenticated;
GRANT UPDATE (data,updated_at) ON public.workspaces TO authenticated;
GRANT SELECT,DELETE,UPDATE (read) ON public.notifications_log TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.driver_days,public.payrolls,public.invoices,
  public.other_costs,public.notes,public.settings,public.month_locks TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.workspaces,public.profiles,public.drivers,public.audit_log,
  public.notifications_log,public.push_subscriptions,public.driver_days,public.payrolls,public.invoices,
  public.other_costs,public.notes,public.settings,public.month_locks TO service_role;
REVOKE CREATE ON SCHEMA public FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_user_role(),public.get_user_workspace(),public.get_driver_id()
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_role(),public.get_user_workspace(),public.get_driver_id()
  TO authenticated,service_role;

-- Reverse 004's future grants for this creator. Unrelated objects, managed
-- extensions and other owners must be inspected with the catalog checklist.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC,anon,authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC,anon,authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.register_owned_push_subscription(p_workspace_id uuid, p_user_id uuid,
  p_user_name text, p_subscription jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  IF jsonb_typeof(p_subscription->'endpoint') IS DISTINCT FROM 'string'
     OR p_subscription->>'endpoint' NOT LIKE 'https://%'
     OR octet_length(p_subscription->>'endpoint') > 4096
     OR jsonb_typeof(p_subscription#>'{keys,p256dh}') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_subscription#>'{keys,auth}') IS DISTINCT FROM 'string'
     OR coalesce(p_subscription#>>'{keys,p256dh}','') = '' OR coalesce(p_subscription#>>'{keys,auth}','') = '' THEN
    RETURN false;
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE workspace_id = p_workspace_id AND id = p_user_id FOR SHARE;
  IF NOT FOUND OR actor.name IS DISTINCT FROM p_user_name THEN RETURN false; END IF;
  IF actor.role <> 'admin' THEN
    IF actor.role <> 'driver' OR actor.name = 'Logistyk' THEN RETURN false; END IF;
    PERFORM 1 FROM public.drivers WHERE workspace_id = actor.workspace_id AND profile_id = actor.id
      AND active IS TRUE AND app_driver_id IN ('zenia','rafal') FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  INSERT INTO public.push_subscriptions AS s (workspace_id,user_id,user_name,subscription,ownership_verified)
    VALUES (actor.workspace_id,actor.id,actor.name,p_subscription,true)
    ON CONFLICT ((subscription->>'endpoint')) DO UPDATE
    SET subscription = EXCLUDED.subscription, user_name = EXCLUDED.user_name
    WHERE s.ownership_verified AND s.workspace_id = EXCLUDED.workspace_id AND s.user_id = EXCLUDED.user_id;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.register_owned_push_subscription(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_owned_push_subscription(uuid,uuid,text,jsonb) TO service_role;

CREATE FUNCTION public.audit_workspace_saved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO STRICT actor FROM public.profiles
    WHERE id = auth.uid() AND workspace_id = NEW.id AND role = 'admin' FOR SHARE;
  INSERT INTO public.audit_log (workspace_id,user_id,user_name,action,entity,entity_id,description,old_value,new_value)
    VALUES (NEW.id,actor.id,actor.name,'workspace_saved','workspace',NEW.id::text,'Zapisano dane firmy.',
      jsonb_build_object('revision',OLD.updated_at),jsonb_build_object('revision',NEW.updated_at));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.audit_workspace_saved() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER audit_authenticated_workspace_save AFTER UPDATE OF data ON public.workspaces
  FOR EACH ROW WHEN (current_user = 'authenticated' AND OLD.data IS DISTINCT FROM NEW.data)
  EXECUTE FUNCTION public.audit_workspace_saved();

-- 008 did not fix a pre-existing public bucket. Storage routes use service_role
-- or signed URLs. A broader policy for another bucket must not expose this one.
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('paragony','paragony',false,6291456,ARRAY['image/jpeg','image/png','image/gif','image/webp','image/heic','image/heif'])
ON CONFLICT (id) DO UPDATE SET public=false WHERE storage.buckets.public IS DISTINCT FROM false;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('storage.objects'::regclass,'storage.buckets'::regclass)
             AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Storage RLS is disabled; owner review required.';
  END IF;
END $$;
CREATE POLICY papitrans_private_objects ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
  USING (bucket_id <> 'paragony') WITH CHECK (bucket_id <> 'paragony');
CREATE POLICY papitrans_private_bucket ON storage.buckets AS RESTRICTIVE FOR ALL TO anon,authenticated
  USING (id <> 'paragony') WITH CHECK (id <> 'paragony');
NOTIFY pgrst,'reload schema';
COMMIT;
