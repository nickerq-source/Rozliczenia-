-- Read-only release gate. Raises on a failed invariant instead of reporting a
-- misleading green result. Does not simulate a user or change any DB objects.
BEGIN TRANSACTION READ ONLY;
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

-- Specific OWNER-confirmed installation: must be run before enabling writers.
-- Fresh installs with different identities use the generic gate above instead.
DO $$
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
END $$;
COMMIT;
