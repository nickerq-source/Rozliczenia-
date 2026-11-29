-- OWNER: independent check after binding / deployment but BEFORE releasing access.
-- No Auth changes, no session simulation, no financial data or credentials read.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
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

DO $dormant$
BEGIN
  -- Auth stores an expiry, not ban_duration. Allow a minute of timestamp skew
  -- at creation, not a short ban. Never read credentials or user_metadata.
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.email='rafal@papitrans.local'
    AND u.created_at IS NOT NULL AND u.banned_until > clock_timestamp()
    AND u.banned_until >= u.created_at + interval '876000 hours' - interval '1 minute'
    AND u.last_sign_in_at IS NULL AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id=u.id)) THEN
    RAISE EXCEPTION 'Rafal must be the dormant, long-banned account with no sign-in or sessions.';
  END IF;
END $dormant$;
COMMIT;
