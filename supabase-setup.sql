-- The token-only bootstrap predates Supabase Auth. It must not provision or
-- grant access, including when accidentally run on an existing installation.
DO $$
BEGIN
  RAISE EXCEPTION 'Wycofany instalator. Uzyj migracji zgodnie z supabase/RELEASE-015.md.';
END $$;
