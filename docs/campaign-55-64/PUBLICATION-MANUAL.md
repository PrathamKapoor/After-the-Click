# Owner only: verify before any publication
This is a manual proposal, not an executable publication script. The cloud
campaign neither pushed nor opened a PR nor deployed or submitted anything.
Read START-HERE and the exact RELEASE-MANIFEST in the transfer first. The
existing stable and next deployments remain independent, unverified targets.

## 1. Verify, preserve, clone
Compare the ZIP's SHA-256 to the separately delivered value (Get-FileHash or
sha256sum), extract to a NEW directory, validate every manifest entry and path,
then check the candidate HEAD and tree against the final manifest. Confirm
git status --porcelain is empty, git fsck --full, and
git merge-base --is-ancestor 4aa62c5d567b811543cbbe2d98a1008b0865fdca HEAD.
Preserve the verified source unchanged. Run all later inspection on a separate
standalone clone of the candidate bundle; record the local HEAD, tree and UTC
observation time. No upstream is assumed.

## 2. Inspect current remote and previews (owner, read-only)
Check git remote get-url origin; canonical is
https://github.com/PrathamKapoor/After-the-Click.git. Set this only in an
isolated comparison clone if it currently names a local bundle, after verifying
the owner and URL manually. Never paste a token into a URL.
Use gh auth status (do not print or copy credentials), gh repo view
PrathamKapoor/After-the-Click --json nameWithOwner,defaultBranchRef and
gh pr list --repo PrathamKapoor/After-the-Click --state open. Inspect rulesets,
required signatures, allowed push identities and current branch protections
in GitHub; repository-local owner metadata does not constitute a signature.
Do not weaken protection policies. Check Git LFS/submodules if applicable.
git ls-remote --symref origin HEAD and git ls-remote --heads origin show current
remote refs without modifying the remote. In BOTH Vercel projects record team,
project ID, connected repo, root directory, production branch, ignored build
step, preview branch rules and auto-preview triggers. A push can deploy even
without promotion. **Stop before any push if mapping or permission is uncertain.**

Fetch each required existing branch into a previously unused LOCAL comparison
namespace. Record branch name, complete SHA, time and intended release target.
Example for existing main (repeat only for refs actually present):

~~~sh
git fetch --no-tags origin refs/heads/main:refs/atc-inspect/session1/main
git merge-base HEAD refs/atc-inspect/session1/main
git rev-list --left-right --count HEAD...refs/atc-inspect/session1/main
git log --oneline --graph --left-right HEAD...refs/atc-inspect/session1/main
git diff --stat refs/atc-inspect/session1/main HEAD
~~~

Left/right counts mean commits reachable only from LOCAL/REMOTE respectively.
0/0 = equal; positive/0 = local ahead; 0/positive = local behind; both positive
= diverged. A missing remote branch is not evidence of an empty repository.
No merge base = unrelated; stop. Behind or diverged: on a NEW integration
branch review both histories and resolve deliberately; rerun full acceptance,
then make a new manifest and bundle. Never force, reset, rebase existing history,
replace main or assume that a stale remote-tracking ref is current.

## 3. Exact manual-only publication (not preapproved)
Only after both owners of deployment scope and repository scope agree, validate
that the proposed new branch does not exist. No push is the default. Replace
ACTUAL_VERIFIED_FINAL_SHA with the full current qualified commit from the
manifest. Recheck immediately before the actual push because refs can change.
If absent/authorization/preview isolation cannot be proven, stop.

~~~sh
git ls-remote --exit-code --heads origin refs/heads/review/openverse-build64-private
# Must exit 2 for absent; transport/auth errors are NOT absence.
git push --dry-run origin ACTUAL_VERIFIED_FINAL_SHA:refs/heads/review/openverse-build64-private
# Only with explicit owner permission for this exact SHA, destination AND preview:
git push origin ACTUAL_VERIFIED_FINAL_SHA:refs/heads/review/openverse-build64-private
git ls-remote --heads origin refs/heads/review/openverse-build64-private
~~~

The example branch name does not make anything private. A push to a public
repo IS publication. Do not push tags, all branches, main, or an existing
branch. Compare the returned SHA to the final qualified SHA. No PR unless
separately authorized. No competition submission, automatic promotion or
assumption that a checkmark means a real job executed.

## 4. Host isolation, smoke and rollback
Prepare Vercel frontend/functions separately from a persistent authenticated
worker; serverless functions are neither a durable worker nor a writable
long-lived SQLite store. Use a fresh disposable Neon branch/database and scoped
application role for Preview only; keep production credentials absent. Select
DATABASE_URL before POSTGRES_URL fallback; never leave a conflicting production
value in the higher-priority variable. Migrate only after verifying project,
branch, database, role and backup/recovery. For managed databases use a
database-native restore point and rehearse restoring into a SEPARATE database.
Never restore over production from this guide. Preview auth needs a new
BETTER_AUTH_SECRET, exact HTTPS PUBLIC_ORIGIN and authorized callback matching
/api/auth/callback/google under that origin; explicitly register provider
settings only after approval. No wildcard origin, secret in browser env, or
public runner token. Regenerate blank examples from Deployment/environment.example.
Supply the worker its own scoped repo grant and matching control-plane origin.
Unavailable runner = pending/unsupported; never silently run arbitrary code
inside a Vercel function or downgrade isolation.

After explicit hosted permission, verify remote SHA and actual Actions run
ID, job name/conclusion, exact candidate/base revisions, output receipt and
downloaded artifact content. Run check-release-artifact.mjs on extracted
artifact using verified BASE_SHA and HEAD_SHA plus --policy TRUSTED_POLICY_PATH
from the independently verified baseline installation. The checker verifies
receipt recomputation, exact policy/collector binding and consistent decision,
exit, findings and summary; reported impact and raw provenance are not
independently authenticated by this check. Without an explicit policy only
fail-closed status semantics are accepted. A skipped job, empty artifact,
wrong revision or nonexecution artifact is not a pass. The prepared workflow
refuses candidate execution unless a trusted reusable invocation explicitly
authorizes both reviewed synthetic revisions. Fork content and third-party
targets are not hostile-code-contained by the trusted local reference runner.
Confirm preview identifies frontend AND backend revisions, readiness, synthetic
account isolation, anonymous A/B/C/D journey, withheld evidence, independent
receipt, scoped runner auth, expiry/reset and cold starts. Confirm Google login
and callback with an authorized disposable account separately. No real charges.
Rollback: route to prior known-good preview without touching either production
site; disconnect the disposable worker, expire its tokens, quarantine suspect
artifacts and isolate/recover the disposable DB. Recheck both original sites
by their verified revision. Preserve the failed evidence; a rolled-back UI
does not undo persistent effects. Production promotion requires separate review.

## Two devices, no remote
Start each from the SAME externally verified bundle, preserve immutable master
copy, and create a different branch, e.g. device/windows-x64 or device/arm64.
Record base SHA, current tip, tree, test environment and changes. Keep secrets
and dependencies out of commits. Create a bundle naming only that branch with
git bundle create device-x64.bundle refs/heads/device/windows-x64; compute a
separate SHA-256 and verify it after transfer. Check git bundle list-heads and
git bundle verify in an independent receiving clone. Fetch from the BUNDLE
into a new refs/device-transfer/... ref, compare merge base/counts/graph/diff
against the receiving branch; merge on a NEW integration branch, preserving
both original branches. Requalify relevant native and full release checks. Use
the same verified bundle/manifest handoff back to cloud. Avoid shared mutable
working directories, automatic pull and any overwrite of newer device edits.
