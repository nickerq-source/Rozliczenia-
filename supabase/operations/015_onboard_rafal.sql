-- Owner-only, stand-alone SQL Editor operation. Run the entire file, never a selection.
-- The release test keeps the embedded 015 gates in sync with their read-only originals.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
-- Short maintenance window. Serialize first-time provisioning and freeze the
-- account/role/session evidence through commit; do not run under ordinary traffic.
LOCK TABLE auth.users,auth.sessions IN SHARE MODE;
LOCK TABLE public.profiles,public.drivers,public.push_subscriptions,public.audit_log IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  t text; r text; op text; col record; writable boolean; allowed boolean;
  fn regprocedure;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r AND (rolsuper OR rolbypassrls))
       OR pg_has_role(r,'service_role','MEMBER') OR has_schema_privilege(r,'public','CREATE') THEN
      RAISE EXCEPTION 'Unexpected privileged API role: %',r;
    END IF;
    FOREACH t IN ARRAY ARRAY['workspaces','profiles','drivers','driver_days','payrolls',
      'invoices','other_costs','notes','audit_log','push_subscriptions','notifications_log','settings','month_locks'] LOOP
      IF NOT (SELECT relrowsecurity AND NOT pg_has_role(r,relowner,'MEMBER')
              FROM pg_class WHERE oid=format('public.%I',t)::regclass) THEN
        RAISE EXCEPTION 'RLS bypass on % for %',t,r;
      END IF;
      writable := t IN ('driver_days','payrolls','invoices','other_costs','notes','settings','month_locks');
      FOREACH op IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
        allowed := r='authenticated' AND (
          (op='SELECT' AND t<>'push_subscriptions') OR
          (op IN ('INSERT','UPDATE','DELETE') AND writable) OR (op='DELETE' AND t='notifications_log'));
        IF has_table_privilege(r,format('public.%I',t),op) <> allowed THEN
          RAISE EXCEPTION 'Unexpected effective table privilege: % %.%',r,t,op;
        END IF;
        IF op IN ('SELECT','INSERT','UPDATE','REFERENCES') THEN
          FOR col IN SELECT attname FROM pg_attribute WHERE attrelid=format('public.%I',t)::regclass
            AND attnum>0 AND NOT attisdropped LOOP
            IF has_column_privilege(r,format('public.%I',t),col.attname,op) <>
              (allowed OR (r='authenticated' AND op='UPDATE' AND
                ((t='notifications_log' AND col.attname='read') OR
                 (t='workspaces' AND col.attname IN ('data','updated_at'))))) THEN
              RAISE EXCEPTION 'Unexpected effective column privilege: % %.%.%',r,t,col.attname,op;
            END IF;
          END LOOP;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.get_driver_id()'::regprocedure,'public.get_user_role()'::regprocedure,
        'public.get_user_workspace()'::regprocedure,'public.audit_workspace_saved()'::regprocedure,
        'public.register_owned_push_subscription(uuid,uuid,text,jsonb)'::regprocedure] LOOP
      IF has_function_privilege(r,fn,'EXECUTE') <>
        (r='authenticated' AND fn IN ('public.get_driver_id()'::regprocedure,
          'public.get_user_role()'::regprocedure,'public.get_user_workspace()'::regprocedure)) THEN
        RAISE EXCEPTION 'Unexpected function privilege: % %',r,fn;
      END IF;
    END LOOP;
    IF to_regclass('public.fuel_entries') IS NOT NULL THEN
      IF has_table_privilege(r,'public.fuel_entries','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(r,'public.fuel_entries','SELECT,INSERT,UPDATE,REFERENCES')
        OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.fuel_entries'::regclass)
        OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='fuel_entries') THEN
        RAISE EXCEPTION 'Unexpected legacy fuel access: %',r;
      END IF;
    END IF;
    IF to_regprocedure('public.guard_driver_fuel_pending_update()') IS NOT NULL AND
       has_function_privilege(r,to_regprocedure('public.guard_driver_fuel_pending_update()'),'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected legacy trigger function access: %',r;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role','public.register_owned_push_subscription(uuid,uuid,text,jsonb)','EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND
       (policyname='Publiczny dostep' OR tablename='push_subscriptions'))
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.workspaces'::regclass AND
       tgname='audit_authenticated_workspace_save' AND tgenabled IN ('O','A'))
     OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='paragony' AND public IS FALSE)
     OR (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND permissive='RESTRICTIVE' AND
         (tablename,policyname) IN (('objects','papitrans_private_objects'),('buckets','papitrans_private_bucket'))) <> 2 THEN
    RAISE EXCEPTION 'RPC, policy, audit trigger or private bucket invariant failed.';
  END IF;
END $$;

DO $onboard$
DECLARE
  ws uuid; z uuid; zd uuid; r uuid; rd uuid;
  login constant text := 'rafal@papitrans.local';
  display_name constant text := 'Rafał Gustab';
BEGIN
  -- Only the later full two-binding assertion can accept a replay. Never
  -- recreate missing rows or use an existing binding as proof of a prior gate.
  IF EXISTS (SELECT 1 FROM public.audit_log WHERE action='rafal_bound_015') THEN RETURN; END IF;

  -- Original one-driver installation gate, before the first INSERT.
  DECLARE
    ws uuid;
  BEGIN
    SELECT p.workspace_id INTO STRICT ws FROM public.profiles p JOIN auth.users u ON u.id=p.id
    JOIN public.drivers d ON d.workspace_id=p.workspace_id AND d.profile_id=p.id
    WHERE u.email='kier01@papitrans.local' AND p.email=u.email AND p.name='Yevhenii'
      AND p.role='driver' AND d.name=p.name AND d.active IS TRUE AND d.app_driver_id='zenia';
    IF (SELECT count(*) FROM public.profiles WHERE workspace_id=ws AND role='admin') <> 2
      OR (SELECT count(*) FROM public.profiles WHERE workspace_id=ws AND role='driver' AND name='Logistyk') <> 1
      OR (SELECT count(*) FROM public.drivers WHERE workspace_id=ws AND active IS TRUE AND app_driver_id IS NOT NULL) <> 1
      OR EXISTS (SELECT 1 FROM public.drivers d JOIN public.profiles p ON p.id=d.profile_id
          WHERE d.workspace_id=ws AND d.app_driver_id IS NOT NULL AND (p.role<>'driver' OR p.name='Logistyk'))
      OR EXISTS (SELECT 1 FROM public.push_subscriptions WHERE ownership_verified) THEN
      RAISE EXCEPTION 'Unexpected initial binding, admin, Logistyk or push trust state.';
    END IF;
  END;

  SELECT p.workspace_id,p.id,d.id INTO STRICT ws,z,zd FROM public.profiles p
  JOIN auth.users u ON u.id=p.id JOIN public.drivers d ON d.workspace_id=p.workspace_id AND d.profile_id=p.id
  WHERE u.email='kier01@papitrans.local' AND p.email=u.email AND p.name='Yevhenii' AND p.role='driver'
    AND d.name=p.name AND d.active IS TRUE AND d.app_driver_id='zenia';
  SELECT u.id INTO STRICT r FROM auth.users u WHERE u.email=login AND u.deleted_at IS NULL
    AND u.is_anonymous IS FALSE AND u.is_sso_user IS FALSE
    AND u.raw_app_meta_data @> jsonb_build_object('papitrans_provisioning','rafal-security-015','papitrans_workspace',ws::text);

  BEGIN
    -- Auth stores an expiry, not ban_duration. Allow a minute of timestamp skew
    -- at creation, not a short ban. Never read credentials or user_metadata.
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.email='rafal@papitrans.local'
      AND u.created_at IS NOT NULL AND u.banned_until > clock_timestamp()
      AND u.banned_until >= u.created_at + interval '876000 hours' - interval '1 minute'
      AND u.last_sign_in_at IS NULL AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id=u.id)) THEN
      RAISE EXCEPTION 'Rafal must be the dormant, long-banned account with no sign-in or sessions.';
    END IF;
  END;

  -- The initial contract is AUTH-ONLY. Even an apparently matching partial
  -- profile or a disabled historical row must be reviewed, never adopted.
  IF r=z OR (SELECT count(*) FROM auth.users WHERE lower(btrim(email))=login) <> 1
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id=r OR lower(btrim(email))=login OR
       (workspace_id=ws AND lower(btrim(name)) IN ('rafal','rafał','rafal gustab','rafał gustab')))
    OR EXISTS (SELECT 1 FROM public.drivers WHERE profile_id=r OR (workspace_id=ws AND
       (app_driver_id='rafal' OR lower(btrim(name)) IN ('rafal','rafał','rafal gustab','rafał gustab')))) THEN
    RAISE EXCEPTION 'Expected a new Auth-only account and an unused Rafal binding; no records adopted.';
  END IF;
  INSERT INTO public.profiles(id,email,name,role,workspace_id) VALUES (r,login,display_name,'driver',ws);
  INSERT INTO public.drivers(workspace_id,profile_id,name,active,app_driver_id)
    VALUES (ws,r,display_name,true,'rafal') RETURNING id INTO rd;
  INSERT INTO public.audit_log(workspace_id,user_name,action,entity,entity_id,description,new_value)
    VALUES (ws,session_user,'rafal_bound_015','driver',rd::text,'Przypisano odrębne konto kierowcy Rafała.',
      jsonb_build_object('profile_id',r,'app_driver_id','rafal','zenia_profile_id',z,'zenia_driver_id',zd));
END $onboard$;

-- Mandatory on BOTH paths. A replay after separately approved activation
-- verifies ownership and provenance, never re-bans or changes Auth.
DO $bindings$
DECLARE
  ws uuid; z uuid; zd uuid; r uuid; rd uuid;
  receipt public.audit_log%ROWTYPE;
BEGIN
  SELECT p.workspace_id,p.id,d.id INTO STRICT ws,z,zd
  FROM auth.users u JOIN public.profiles p ON p.id=u.id JOIN public.drivers d
    ON d.profile_id=p.id AND d.workspace_id=p.workspace_id
  WHERE u.email='kier01@papitrans.local' AND p.email=u.email AND p.name='Yevhenii'
    AND p.role='driver' AND d.name=p.name AND d.active IS TRUE AND d.app_driver_id='zenia';
  SELECT p.id,d.id INTO STRICT r,rd
  FROM auth.users u JOIN public.profiles p ON p.id=u.id JOIN public.drivers d
    ON d.profile_id=p.id AND d.workspace_id=p.workspace_id
  WHERE p.workspace_id=ws AND u.email='rafal@papitrans.local' AND p.email=u.email
    AND p.name='Rafał Gustab' AND p.role='driver' AND d.name=p.name AND d.active IS TRUE AND d.app_driver_id='rafal'
    AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND u.is_sso_user IS FALSE
    AND u.raw_app_meta_data @> jsonb_build_object('papitrans_provisioning','rafal-security-015','papitrans_workspace',ws::text);
  SELECT * INTO STRICT receipt FROM public.audit_log WHERE action='rafal_bound_015';
  IF z=r OR zd=rd OR receipt.user_id IS NOT NULL OR receipt.old_value IS NOT NULL
    OR receipt.workspace_id IS DISTINCT FROM ws OR receipt.entity IS DISTINCT FROM 'driver'
    OR receipt.entity_id IS DISTINCT FROM rd::text OR receipt.new_value IS DISTINCT FROM
      jsonb_build_object('profile_id',r,'app_driver_id','rafal','zenia_profile_id',z,'zenia_driver_id',zd)
    OR (SELECT count(*) FROM auth.users WHERE lower(btrim(email)) IN ('rafal@papitrans.local','kier01@papitrans.local')) <> 2
    OR (SELECT count(*) FROM public.profiles WHERE lower(btrim(email)) IN ('rafal@papitrans.local','kier01@papitrans.local')) <> 2
    OR (SELECT count(*) FROM public.profiles WHERE workspace_id=ws AND role='admin') <> 2
    OR (SELECT count(*) FROM public.profiles WHERE workspace_id=ws AND role='driver' AND name='Logistyk') <> 1
    OR EXISTS (SELECT 1 FROM public.drivers WHERE id NOT IN (zd,rd) AND
      (profile_id IN (z,r) OR (workspace_id=ws AND app_driver_id IS NOT NULL)))
    OR EXISTS (SELECT 1 FROM public.profiles WHERE workspace_id=ws AND id<>r
      AND lower(btrim(name)) IN ('rafal','rafał','rafal gustab','rafał gustab'))
    OR EXISTS (SELECT 1 FROM public.drivers WHERE workspace_id=ws AND id<>rd
      AND lower(btrim(name)) IN ('rafal','rafał','rafal gustab','rafał gustab')) THEN
    RAISE EXCEPTION 'Expected exactly the two verified bindings and their 015 onboarding receipt.';
  END IF;
END $bindings$;
COMMIT;
