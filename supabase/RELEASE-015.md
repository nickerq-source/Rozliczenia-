# 015: owner rollout checklist

**Stan wydania, 29 listopada 2026:** na głównym Vercelu potwierdzono wersję
zgodną ze starą bazą. Nie jest to potwierdzenie uruchomienia
migracji 015 ani wymiany ujawnionych haseł. Nie uznawaj testów na przykładowej
bazie za odczyt produkcyjnych reguł. Oddzielnie od zmiany kodu trzeba
zakończyć rotację kont i sprawdzić wynik kontroli w SQL Editor.

W chwili przygotowania wydania sprawdzono dwa konta administratorów,
jedno rzeczywiste konto kierowcy (Żenia) oraz historyczny profil Logistyka.
Nie nadawaj mu dostępu Rafała. Zatwierdzone odrębne konto Rafała przypisz
wyłącznie w kroku po początkowej bramce 015 opisanym poniżej.

Do not use the historical token bootstrap. It deliberately raises an error.
This release upgrades the existing Auth-backed schema; it is not a reset,
seed script, or instruction to replay the entire migrations directory.

## Existing installation

1. Take a restorable private backup and rehearse the upgrade on an isolated
   copy. Pause writes, push senders, reminders and old application versions
   (including callable old deployments). Old service-role code bypasses RLS.
2. Run `checks/015_catalog.sql` read-only and retain its results privately.
   Expect one exact upgrade candidate, zero duplicate active profile groups,
   zero mismatched driver workspaces. Record row counts for push and any
   legacy fuel table. Check the effective grants, policies, views, RPCs,
   default privilege creators, publications and grants on the optional
   `net` extension. Stop on unexpected browser privileges, unreviewed
   legacy/backup objects, exposed owner-rights views or callable privileged
   routines. Review Supabase's exposed API schemas separately. Merely seeing
   a role grant in SQL does not establish HTTP reachability or vice versa.
3. Apply **only** `migrations/015_release_access.sql` as the application schema
   owner. Do **not** run 003, 012, 013 or a draft 014 on this installation.
   012 would drop the legacy fuel table. 015 accepts both shapes, preserves
   fuel data/triggers and does not change the role constraint. It does not
   rewrite workspace JSON or calculate tax. The transaction stops on unknown
   policies, duplicate active bindings, incompatible FKs or lock timeout;
   investigate instead of editing/deleting conflicting records to force it through.
4. While writers remain paused, run `checks/015_postconditions.sql` then
   `checks/015_catalog.sql`. The former raises on a failed gate; its second
   block specifically expects the owner-confirmed installation (two admins,
   one legacy Logistyk, one provisioned driver, zero verified subscriptions).
   Check that storage object policies are restrictive, the bucket is private,
   old counts are unchanged, the intended realtime publication is present and
   there are no unreviewed effective grants on extra relations or RPCs.
   A different deployment needs its own identity expectations, not a waiver.
5. For this installation, **before enabling writers, push or the new UI**, run
   the [separate Rafał cutover](#rafał-cutover). The one-driver gate above
   describes the moment *before* provisioning; never change it to expect two.
   After the pre-activation checks pass, enable the matching server/UI and resume jobs.
   Confirm both admins can save/read history, the driver's mobile session
   only shows its own pay, notes and permitted entries, and Logistyk still
   receives only the existing server-filtered settlement view. Migration 015
   itself creates no Rafał account. New tagged notes and recipient-specific notifications are
   visible to their recipient; existing untagged data remains admin-only.
   Renew push on a real device through the normal UI. Old endpoint owners are
   never inferred. A refreshed device must use a new endpoint for a legacy row.
6. If a pre-commit failure occurs, the migration rolls back as a unit. If a
   post-commit gate fails, keep services paused. Diagnose and fix forward,
   or restore the verified backup under maintenance; do not re-enable the old
   public policy, broad grants or old push senders. Do not replay 004 afterwards.

## Rafał cutover

Wydanie integracyjne wymaga także `migrations/016_driver_decision.sql`.
Zastosuj je w tym samym oknie serwisowym po pomyślnej kontroli 015 i powiązaniu Rafała,
przed uruchomieniem nowej aplikacji. Nie uruchamiaj dawnej roboczej migracji 014.
016 dodaje wyłącznie transakcję dla serwera: decyzja administratora, zapis historii
i powiadomienie administratorów. Zwykłe sesje użytkowników nie mogą wywołać tej funkcji.
Przed wdrożeniem ponownie sprawdź powiązania, reguły dostępu oraz `npm run check:release-schema`.

1. **Prepare, do not activate.** Create only the Auth account
   `rafal@papitrans.local`, with `ban_duration=876000h`. Set trusted
   `app_metadata.papitrans_provisioning` to `rafal-security-015` and
   `app_metadata.papitrans_workspace` to Żenia's verified workspace UUID.
   Do not invite, sign in, or create profile/driver rows manually.
2. **Initial gate.** Keep writers and old deployments paused. After 015,
   run the [original one-driver gate](checks/015_postconditions.sql) and
   review [the catalog](checks/015_catalog.sql). Only Żenia should be bound.
3. **Bind.** Run the [whole owner SQL file](operations/015_onboard_rafal.sql)
   in SQL Editor during maintenance. It briefly locks Auth and app tables,
   repeats the initial gate, then inserts only Rafał's profile, driver row
   and audit receipt. No Auth or pay data is changed.
4. **Deploy with the ban in place.** Run the [two-binding check](checks/015_rafal_pre_activation.sql)
   before and after deployment. It requires the distinct Żenia/Rafał bindings,
   intact admin and Logistyk roles, the expected long ban, and no Rafał session
   or prior sign-in. On any mismatch or timeout, stop. Do not reassign or delete rows.
5. **Activate separately.** Keep the ban until the owner arranges secure
   out-of-band password delivery and authorizes activation. Only then lift it
   through Auth administration. No passwords in SQL, logs, chat or Git.

A retry validates both identities and the original receipt without writing,
even after legitimate activation. The pre-activation check intentionally
fails after activation; do not weaken either gate.

## Authorization and future provisioning

Only the exact unique Auth email, same profile ID/email/name, same workspace,
driver role, active status and matching Yevhenii driver row qualify for the
legacy Żenia backfill. Names alone never authorize access. If the known
login exists but the identity does not match, the transaction aborts. When no
such login exists, nothing is inferred and the installation-specific gate fails.
For a future driver, the owner first verifies the Auth UUID, profile role,
workspace and the actual payroll key out of band, then assigns the matching
active driver row its explicit `app_driver_id` (`zenia` or `rafal`). Do not
reuse one person's Auth account or payroll identifier for another person's history.
The two partial unique indexes prevent duplicate active owners or keys.

The notification log remains session-readable only to workspace admins. The
driver API uses an explicit recipient and allowlisted events. The session can
update only the read flag on notifications; it cannot insert audit/notice rows
or read/write push endpoints. The service-only RPC performs a single unique
index upsert; conflicting, legacy or unowned endpoints return false. Only new
trusted rows are deliverable. The workspace trigger logs authenticated admin
data changes in the same transaction; no full financial snapshots are logged.
Service-role operations must record their own truthful event in their route.

Future RPCs need explicit revocation from PUBLIC and both API roles before
commit. PostgreSQL's global PUBLIC function defaults and grants made by other
creators are not undone by per-schema default revocations. Do not change
managed extensions or other applications' ownership without separate review.

## Synthetic verification

From the release root, using PowerShell and a temporary dependency directory:

```powershell
$deps = Join-Path $env:TEMP 'papitrans-release-015-pglite'
npm.cmd install --prefix $deps --ignore-scripts --no-save --no-audit --no-fund @electric-sql/pglite@0.3.14
$env:PGLITE_MODULE = (Resolve-Path (Join-Path $deps 'node_modules/@electric-sql/pglite')).Path
node --test supabase/tests/release-access.test.cjs
```

The runner constructs PostgreSQL in memory. No Supabase URL or credential
is used. It tests the 013 schema, older fuel schemas with and without the
trigger, effective ACLs, ordinary two-admin/two-driver workflows, legacy
Logistyk, a separate workspace, private storage and legacy endpoint retention.
It also checks Auth-only onboarding, rollback on conflicting identity or
permissions, exact two-driver ownership, retained pay data, and idempotence
both during the ban and after simulated activation. The embedded
engine does not test hosted PostgREST, Realtime, simultaneous DB connections,
real push delivery or mobile browser rendering.
