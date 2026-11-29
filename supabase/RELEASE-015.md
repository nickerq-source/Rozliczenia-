# 015: owner rollout checklist

**Stan wydania, 29 listopada 2026:** na głównym Vercelu potwierdzono wersję
`9bbcc10`, zgodną ze starą bazą. Nie jest to potwierdzenie uruchomienia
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

| Order | Owner action | Pass condition |
| --- | --- | --- |
| 1 | Create the **Auth-only** account `rafal@papitrans.local` through trusted Auth administration, with `ban_duration=876000h`. Do not invite, sign in, or create a profile or driver row manually. | Record the Auth UUID privately. Its admin-controlled `app_metadata` contains the exact strings `papitrans_provisioning=rafal-security-015` and `papitrans_workspace=<UUID of Żenia's verified workspace>`. User-editable `user_metadata` does not count. |
| 2 | Keep old app versions and writers paused. Apply 015, run [the original initial gate](checks/015_postconditions.sql) and review [the catalog](checks/015_catalog.sql). | Still only Żenia bound, two admins, legacy Logistyk, no verified push endpoints. A dormant Auth account alone does not change this. |
| 3 | Run [the entire onboarding SQL](operations/015_onboard_rafal.sql) once as database owner during maintenance. | It rechecks the initial gate under locks **before** the first write. Only three rows are inserted atomically: the exact driver profile, the active `rafal` driver row, and a dedicated audit receipt. No Auth, pay, workspace JSON, existing profile or driver row is updated. |
| 4 | Run [the two-binding pre-activation gate](checks/015_rafal_pre_activation.sql). Deploy the matching application with the account **still banned**, then repeat this read-only gate. | Exactly `zenia` and `rafal` in the verified workspace, distinct Auth and driver UUIDs, correct roles and receipt, original admins and Logistyk role intact. Rafał still has no sign-in or session and retains the long ban. Do not try a real login as part of this check. |
| 5 | Only after the owner has arranged secure, out-of-band credential delivery and separately authorized access, complete delivery and lift the ban through trusted Auth administration. | This is a separate owner action, never performed by either SQL file. Keep passwords, recovery links and tokens out of SQL, chat, logs and Git. After activation, verify the normal mobile driver view under the owner's rollout procedure. |

Use the complete files in SQL Editor; they have no psql-only commands. The
onboarding transaction briefly blocks concurrent writes to Auth users/sessions
and app identity, push and audit tables. On lock timeout, missing identity,
wrong metadata, prior sign-in/session, short ban, or an existing partial or
conflicting record, stop and investigate. Do not rename, delete or reassign
Żenia, Logistyk or an existing driver to make the gate pass. The ban is
checked from the stored expiry against creation plus 876000 hours (one minute
of timestamp tolerance), and must still be in force.

A retry recognizes only the transaction's exact audit receipt **and** both
matching bindings. A previously approved active account is not re-banned,
rewritten or re-enabled. The pre-activation gate intentionally fails after
activation; use it before releasing access, not as a general health check.
If deployment is delayed or a check fails, leave the ban in place. Do not
roll back by deleting the driver's account, payroll history or audit record.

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
