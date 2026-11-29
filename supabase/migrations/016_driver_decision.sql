-- Additive extension of 015. Never install the draft 014 policies.
BEGIN;
DO $$ BEGIN
  PERFORM app_driver_id FROM public.drivers LIMIT 0;
  PERFORM recipient_profile_id FROM public.notifications_log LIMIT 0;
  PERFORM ownership_verified FROM public.push_subscriptions LIMIT 0;
END $$;

CREATE OR REPLACE FUNCTION public.commit_driver_decision(
  p_workspace uuid, p_actor uuid, p_revision timestamptz, p_data jsonb, p_audit jsonb
) RETURNS timestamptz LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor_name text;
  revision timestamptz;
BEGIN
  SELECT name INTO STRICT actor_name FROM public.profiles
    WHERE id = p_actor AND workspace_id = p_workspace AND role = 'admin' FOR SHARE;
  UPDATE public.workspaces
    SET data = p_data, updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
    WHERE id = p_workspace AND updated_at = p_revision
    RETURNING updated_at INTO revision;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.audit_log(workspace_id,user_id,user_name,action,entity,entity_id,old_value,new_value,description)
    VALUES (p_workspace,p_actor,actor_name,p_audit->>'action',p_audit->>'entity',p_audit->>'id',
      p_audit->'before',(p_audit->'after') || jsonb_build_object('revision',revision),p_audit->>'description');
  INSERT INTO public.notifications_log(workspace_id,user_name,action,description,url,recipient_profile_id)
    VALUES (p_workspace,actor_name,p_audit->>'action',p_audit->>'description',p_audit->>'url',NULL);
  RETURN revision;
END $$;
REVOKE ALL ON FUNCTION public.commit_driver_decision(uuid,uuid,timestamptz,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.commit_driver_decision(uuid,uuid,timestamptz,jsonb,jsonb) TO service_role;
COMMIT;
