-- OWNER: run BEFORE and AFTER upgrade. Read-only; no application payloads.
BEGIN TRANSACTION READ ONLY;
SELECT current_user AS migration_operator, current_setting('server_version') AS pg_version;
SELECT role.rolname, role.rolsuper, role.rolbypassrls, member.rolname AS member_of
FROM pg_roles role LEFT JOIN pg_auth_members m ON m.member=role.oid
LEFT JOIN pg_roles member ON member.oid=m.roleid
WHERE role.rolname IN ('anon','authenticated','service_role') ORDER BY 1,4;

-- Effective privileges (not merely direct grants); includes renamed legacy
-- tables, views and any optional attachments table introduced outside this repo.
SELECT r.rolname, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.reloptions,
       pg_get_userbyid(c.relowner) AS owner, v.priv AS effective_privilege
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN pg_roles r
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) v(priv)
WHERE n.nspname IN ('public','net') AND c.relkind IN ('r','p','v','m','f') AND r.rolname IN ('anon','authenticated')
  AND has_table_privilege(r.oid,c.oid,v.priv)
ORDER BY 1,2,3,8;
SELECT r.rolname,n.nspname,c.relname,a.attname,v.priv AS column_only_privilege
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
CROSS JOIN pg_roles r CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) v(priv)
WHERE n.nspname IN ('public','net') AND c.relkind IN ('r','p','v','f') AND r.rolname IN ('anon','authenticated')
  AND has_column_privilege(r.oid,c.oid,a.attnum,v.priv) AND NOT has_table_privilege(r.oid,c.oid,v.priv)
ORDER BY 1,2,3,4;
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies
WHERE schemaname='public' OR (schemaname='storage' AND tablename IN ('objects','buckets'))
ORDER BY 1,2,3;
SELECT r.rolname,n.nspname,p.oid::regprocedure AS callable,p.prosecdef AS security_definer,
       ARRAY(SELECT x FROM unnest(p.proconfig) x WHERE x LIKE 'search_path=%') AS configured_path
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN pg_roles r
WHERE (n.nspname IN ('public','net') OR EXISTS (
  SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
  WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_extension'::regclass
    AND d.deptype='e' AND e.extname IN ('pg_net','http')
)) AND r.rolname IN ('anon','authenticated')
  AND has_schema_privilege(r.oid,n.oid,'USAGE') AND has_function_privilege(r.oid,p.oid,'EXECUTE')
ORDER BY 1,2,3;
SELECT r.rolname,c.oid::regclass AS sequence_name,s.priv
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
CROSS JOIN (VALUES ('USAGE'),('SELECT'),('UPDATE')) s(priv)
WHERE n.nspname IN ('public','net') AND c.relkind='S' AND r.rolname IN ('anon','authenticated')
  AND has_sequence_privilege(r.oid,c.oid,s.priv) ORDER BY 1,2,3;
SELECT pg_get_userbyid(d.defaclrole) AS creator,coalesce(n.nspname,'GLOBAL') AS scope,
       d.defaclobjtype,d.defaclacl FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
WHERE n.nspname='public' OR d.defaclnamespace=0 ORDER BY 1,2,3;
SELECT id,public FROM storage.buckets WHERE id='paragony';
SELECT schemaname,tablename FROM pg_publication_tables WHERE pubname='supabase_realtime' ORDER BY 1,2;
SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public'
  AND tablename IN ('profiles','drivers','notifications_log','push_subscriptions') ORDER BY 1,2;

-- Valid on the Auth schema (001+). A nonzero ambiguity/mismatch needs owner review.
SELECT count(*) AS duplicate_active_profile_groups FROM
  (SELECT workspace_id,profile_id FROM public.drivers WHERE active IS TRUE AND profile_id IS NOT NULL
   GROUP BY 1,2 HAVING count(*)>1) d;
SELECT count(*) AS mismatched_driver_workspaces FROM public.drivers d JOIN public.profiles p ON p.id=d.profile_id
WHERE d.workspace_id IS DISTINCT FROM p.workspace_id;
SELECT count(*) AS exact_upgrade_candidates FROM public.drivers d JOIN public.profiles p
  ON p.id=d.profile_id AND p.workspace_id=d.workspace_id JOIN auth.users u ON u.id=p.id
WHERE d.active IS TRUE AND d.name='Yevhenii' AND p.name=d.name AND p.role='driver'
  AND p.email=u.email AND u.email='kier01@papitrans.local'
  AND (SELECT count(*) FROM auth.users WHERE email='kier01@papitrans.local')=1;
SELECT count(*) AS stored_subscription_rows FROM public.push_subscriptions;
DO $$
DECLARE
  rows_before_or_after bigint;
BEGIN
  IF to_regclass('public.fuel_entries') IS NOT NULL THEN
    SELECT count(*) INTO rows_before_or_after FROM public.fuel_entries;
    RAISE NOTICE 'Retained fuel_entries rows: %',rows_before_or_after;
  ELSE
    RAISE NOTICE 'No legacy fuel_entries table.';
  END IF;
END $$;
COMMIT;
