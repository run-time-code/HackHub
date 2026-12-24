# Database security operations

This runbook separates repository controls from provider-side actions. It is
not evidence that production credentials, network rules, or backups have been
changed.

## Repository controls

- Local Compose runs MongoDB with authentication and binds its published port
  to loopback. `hackhub_app` has only `readWrite` on `hackhub`; the root
  password is held in the untracked `.env.mongo` file.
- Compose creates the application user only when MongoDB initializes a new
  data volume. For an existing volume, create the scoped user using an
  authorized administrative session, update the API URI, verify the app, and
  then remove or disable the old user. Do not wipe a volume containing
  non-disposable data.
- The production API refuses to start without `MONGODB_URI`. The active and
  legacy entrypoints apply CSRF protection to admin mutations.
- User preferences remain backward-compatible `Mixed` data to preserve
  existing and unknown keys. Known profile inputs are validated; no migration
  of production documents was run.
- Refresh, reset, and email-verification tokens are stored as hashes with
  expiry; refresh/reset flows consume or rotate tokens and increment the
  session version. These are repository controls, not evidence of a provider
  credential rotation.
- Soft-deleted accounts are permanently purged after 30 days. Their
  Cloudinary avatar is erased before the user row is deleted; a storage error
  stops that account's purge so it can be retried. Audit logs expire after
  180 days through MongoDB TTL.
- Avatar upload accepts only JPEG, PNG, and WebP signatures before contacting
  Cloudinary. Uploads are direct multipart uploads, not server-side URL
  fetches; therefore there is no user-controlled URL-fetch path in this flow.
  Avatar metadata is stripped with Sharp before upload, and Cloudinary is
  configured to invalidate/reject filename reuse and erase replaced avatars.
  Avatar URLs remain public by product decision because public profiles expose
  avatars. Signed/private delivery would require a separate product and API
  contract change and is intentionally not enabled for public profiles.
- Twelve active CodeQL database-query results in `src/services` were reviewed:
  join-request and team identifiers are ObjectId-validated; notification and
  ownership filters use authenticated IDs; status/unread filters use enums
  or booleans; teammate search escapes regular expressions and builds fixed
  Mongoose filters/aggregation stages from parsed string lists. No user value
  is used as a Mongo operator or query-field name. The request sanitizer also
  removes operator and dotted keys. Existing sanitizer and service tests cover
  these input boundaries. Re-run CodeQL against the remediation commit and
  retain its raw, redacted result before closing the finding.
- Catalogue indexes are declared in `models/Hackathon.js`; use
  `npm run explain:catalogue` against staging data to capture query plans.
  An index declaration alone is not evidence that production query plans are
  appropriate.

## Required provider-side work — still open

Do not mark `DB-01` or `SEC-01` closed until an authorized operator completes
and records all of the following without including secret values:

1. Rotate every historically exposed database credential at the provider.
   Create a dedicated application user limited to `readWrite` on `HackHub`,
   store its URI only in the deployment secret store, deploy it, and revoke
   the old credential.
2. Review provider access logs for the exposure window and record the
   reviewed time range, anomalous access disposition, reviewer, and evidence
   location. Do not paste credentials, tokens, or PII into the record.
3. From an approved test environment, verify the old credential is rejected,
   the new application user can perform only required database operations,
   and an unauthenticated connection is rejected. Record commands and
   redacted results; do not record connection strings.
4. Restrict database ingress to the application network or approved
   allowlist. Verify local MongoDB is loopback-only or remove the service if
   it is not needed. Secure or delete test databases and document the
   authorization for any destructive cleanup.
5. Separate staging, production, and restore databases by deployment and
   credentials. Do not use production credentials in tests.
6. Run `scripts/backup-restore-drill.sh` with source and restore on separate
   MongoDB endpoints and a disposable, isolated non-production target. Set
   `MONGO_PRODUCTION_URI` and `RESTORE_ENDPOINT_ALLOWLIST` to make the script
   reject production and non-allowlisted targets. It verifies both collection
   inventories and SHA-256 checksums of sorted, canonical Extended JSON
   documents; keep those results, the archive checksum, operator, and date in
   the manifest. Protect the archive and temporary verification records as
   sensitive data and follow the approved retention/deletion policy.
7. Review and redact historical audit evidence/screenshots for secrets,
   tokens, local paths, and real PII. Re-run the approved secret scanner and
   attach only redacted output. This repository change does not clean Git
   history or purge provider-side records.
8. Execute `npm run mongo:cleanup-test-db --workspace @hackhub/api` against an
     explicitly named test database only. Set `MONGO_TEST_CLEANUP_URI`,
     `MONGO_TEST_ENDPOINT_ALLOWLIST`, `MONGO_PRODUCTION_URI`,
     `TEST_DATABASE_NAME`, and `TEST_DATABASE_CONFIRMATION=drop-<database-name>`.
     The script refuses production-named databases and databases that do not
     identify as test, QA, or staging.

## Executable MongoDB rotation verification

The repository includes `npm run mongo:rotate-app-user --workspace @hackhub/api`.
It requires an authorized URI and the already-deployed new app URI, and it
never prints credentials or connection strings. To provision or rotate a
user, set only the following environment variables in the operator shell:

```text
MONGO_ADMIN_URI=<authorized administrative URI>
MONGO_APP_URI=<new least-privilege application URI>
MONGO_APP_USERNAME=hackhub_app
MONGO_APP_PASSWORD=<64-character lowercase hexadecimal password>
MONGO_APP_DATABASE=hackhub
MONGO_UNAUTH_URI=<unauthenticated URI to the same endpoint>
MONGO_OLD_APP_URI=<previous credential URI, only for rejection verification>
MONGO_OLD_APP_USERNAME=<previous application username>
```

For the old-credential check, copy `MONGO_OLD_APP_URI` from the previous
deployed secret configuration; do not reconstruct it or substitute a test
password. The script can verify its username, endpoint, and rejection response,
but cannot independently prove that the supplied password is the previously
deployed value.

Run the provision and verification pass without revoking the old user first:

```bash
npm run mongo:rotate-app-user --workspace @hackhub/api
```

Only after this pass succeeds and the deployment is using `MONGO_APP_URI`,
run the complete pass with `--revoke-old` and both old/unauthenticated URIs:

```bash
MONGO_OLD_APP_USERNAME=<previous username> \
npm run mongo:rotate-app-user --workspace @hackhub/api -- --revoke-old
```

The script fails closed if the app role is not exactly
`readWrite@MONGO_APP_DATABASE`, if cluster database listing succeeds for the
app user, if unauthenticated metadata access succeeds, or if the old URI
still authenticates. It requires the new app URI to contain the configured
application username and password, and counts only explicit MongoDB
authentication/authorization failure responses as denied access. Network
errors, DNS failures, timeouts, and other inconclusive errors stop the script;
they are never treated as proof that access was rejected. `--revoke-old`
requires the old URI's username to match `MONGO_OLD_APP_USERNAME` (required
for every run), rejects credentials in `MONGO_UNAUTH_URI`, and requires the
admin, app, old-credential, and unauthenticated URIs to identify the same
MongoDB endpoint. These checks run before user provisioning. It also requires
the old username to differ from the new one for `--revoke-old`, and only drops
it after the new credentials, unauthenticated denial, and old-credential
authentication rejection have all been verified. Revocation is never possible
until both verification URIs and the old username are supplied.
The endpoint comparison checks URI seed hosts or the SRV hostname; it cannot
prove that a DNS alias resolves to the same provider cluster, so verify that
mapping separately before an operator runs the script.

The restore script refuses the same endpoint or database name, database names
containing `prod`, the production endpoint/host, and targets not listed in
`RESTORE_ENDPOINT_ALLOWLIST` (semicolon-separated host endpoints, without
credentials). It also requires `MONGO_PRODUCTION_URI` and
`RESTORE_TARGET_CONFIRMATION=isolated-non-production`. These checks are
guardrails, not proof that different hostnames map to independent clusters;
verify endpoint separation with the provider before running the drill.

## Test evidence to attach when available

- Authenticated local Compose MongoDB ping succeeds and unauthenticated
  access fails from the host.
- API starts with the scoped app URI and fails closed if `MONGODB_URI` is
  absent.
- Tests cover arbitrary preference keys, admin 401/CSRF/404/audit behavior,
  spoofed upload MIME types, hashed/expiring/revoked tokens, and sanitizer
  operator rejection.
- Provider access-log review, old-credential rejection, least-privilege
  verification, separate test/production endpoints, and a successful restore
  are external checks; none is asserted by unit tests.

## Per-path SQLi/NoSQL injection review

The original API CodeQL set contains twelve `js/sql-injection` alerts. The raw
SARIF also contains two alerts in legacy backend code outside this API review.
The review below traces each of the twelve reported API locations to the
current source-to-sink path.
Mongoose is not treated as an injection defense: conclusions rely on fixed
query shapes, scalar/enum validation, escaping, and the request sanitizer.
Current API paths do not let untrusted values supply MongoDB field names,
operators, filters, sort specifications, or aggregation stages. No SQL query
execution or SQL driver was found in the API.

| # | Original CodeQL location → current sink | Input source | Existing validation/sanitization | Can input change query structure? | Conclusion | Supporting test |
|---|---|---|---|---|---|---|
| 1 | `src/services/joinRequestsService.js:120` → `JoinRequest.findOne` in `findPending` | Signed `req.user.id`; route team ID | Team and invitee IDs are checked as ObjectIds; user ID comes from authenticated identity; status is a fixed constant | No; values only | False positive for current path: fixed filter keys/operators and scalar IDs | `test/join-requests.test.js` request/duplicate lifecycle |
| 2 | `src/services/joinRequestsService.js:216` → `JoinRequest.findOne` via `findPending` at `:120` | Invitation body `userId` | Request sanitizer removes operator/dotted keys; `assertObjectId(input.userId)` rejects non-IDs | No; validated scalar only | False positive for current path | `test/join-requests.test.js` invitation flow |
| 3 | `src/services/joinRequestsService.js:262` → `JoinRequest.find` | `req.query.type` | Sanitizer plus exact `request`/`invite` allowlist | No; allowlisted scalar value | False positive for current path | `test/join-requests.test.js` invitation inbox/list flow |
| 4 | `src/services/joinRequestsService.js:293` → `JoinRequest.find` | `req.query.status` | Sanitizer plus exact five-status allowlist; filter keys and `$or` are server-defined | No; allowlisted scalar value | False positive for current path | `test/join-requests.test.js` `/team-requests/mine` status flow |
| 5 | `src/services/joinRequestsService.js:299` → `JoinRequest.countDocuments` | `req.query.status` | Same sanitizer and status allowlist as alert 4 | No; allowlisted scalar value | False positive for current path | `test/join-requests.test.js` `/team-requests/mine` status flow |
| 6 | `src/services/notificationsService.js:44` (stale SARIF line) → current `Notification.create` at `:84` | Server-built notification data; recipient ID comes from authenticated or validated application flow | Fixed notification shape; upstream invitee ID validation in `joinRequestsService.js:203-207`; Mongoose receives an ID value, not a filter object | No; client input does not define document keys/operators | False positive for current create path; original line is stale | `test/notifications.test.js` notification creation |
| 7 | `src/services/notificationsService.js:58` (stale SARIF line) → current list filter at `:106`, `find`/`countDocuments` at `:110-111` | Authenticated user ID and `unreadOnly` query flag | User filter is server-built from auth identity; unread flag maps to fixed `read: false` | No; fixed keys and Boolean value | False positive for current list path; original line is stale | `test/notifications.test.js` authenticated listing/unread flow |
| 8 | `src/services/teamsService.js:139` → `Team.find` | `req.query.hackathonId` and `status` | ObjectId validation for hackathon ID; status allowlisted to `open`/`closed` | No; fixed filter shape and scalar values | False positive for current path | `test/teams.test.js` team listing |
| 9 | `src/services/teamsService.js:144` → `Team.countDocuments` | Same query parameters as alert 8 | Same ObjectId and status guards | No; fixed filter shape and scalar values | False positive for current path | `test/teams.test.js` team listing |
| 10 | `src/services/usersService.js:144` → `User.find` | Discovery `q`, availability, skills, and interests | Availability allowlist; free text and list values are escaped before becoming regex values; sanitizer removes operator/dotted keys | No; fields and `$or` structure are server-defined | False positive for current path | `test/discovery-contract.test.js` search/filter cases |
| 11 | `src/services/usersService.js:150` → `User.countDocuments` | Same discovery query parameters as alert 10 | Same allowlist and regex escaping | No; values only | False positive for current path | `test/discovery-contract.test.js` search/filter cases |
| 12 | `src/services/usersService.js:247` → fixed discovery aggregation and count path | Validated skill/interest arrays and escaped search text | Pipeline stages and sort/limit fields are server-defined; user strings remain scalar data in `$match`/intersection values | No; input cannot supply stages or operators | False positive for current path | `test/discovery-contract.test.js` skill/interest ranking cases |

Alerts 6 and 7 point to stale line numbers in the SARIF; their current sinks
are recorded above. The existing tests exercise each feature path and its
normal validation/authorization behavior; no vulnerable path was accepted,
so no injection-specific fix or CodeQL suppression was added. Re-run CodeQL
against the current commit to refresh locations and confirm the alert set.

## Fresh CodeQL verification (2026-12-19)

**Status: pending; no fresh CodeQL analysis has run.** The original
`security-audit/evidence/codeql.sarif` is the only available result. The
latest branch Actions run inspected was CI run 137, not a CodeQL scan. The
local CodeQL CLI/database and `actionlint` are unavailable; the workflow YAML
was parsed locally with `js-yaml`.

The checkout is branch `nandhini-week6`, PR #41 targeting `main`, at commit
`5aa77577778b46e487d48bbe22d591d0e07b62d6`. The working tree contains
uncommitted remediation changes, so that commit does not include the current
working-tree state. No commit was created or pushed for this verification.

A CodeQL workflow is present locally at `.github/workflows/codeql.yml`. It
scans the full repository (including `apps/api/`, the web app,
`apps/backend-prototype/`, and `backend/`) for JavaScript/TypeScript and GitHub
Actions using `security-extended`. It runs on pushes to all branches (including
`nandhini-week6`), pull requests targeting `main` or `develop`, and manual
dispatch. It has no path filters. The workflow is untracked and absent from
the current remote PR commit; GitHub has not executed it and cannot scan these
local changes yet.

The original SARIF is the only available CodeQL result. It was captured during
the 2026-11-21/22 audit and contains 14 `js/sql-injection` results: the twelve
API paths listed above and two legacy-backend paths. The old locations below
remain baseline references only; without a new analysis, none can be marked
resolved, moved, or still present in the current scan. New findings are
unknown until the workflow runs. The baseline used CodeQL CLI 2.27.5; the
workflow uses the CodeQL Action v4 recommended bundle. Although both use the
`security-extended` suite, query-pack versions may differ, so newly appearing
or disappearing alerts require triage rather than automatic closure. The
original rule metadata assigns `security-severity=8.8` (HIGH); this is the
CodeQL alert rating, not confirmation that each path is exploitable.

| Group | Original SARIF locations | Fresh-analysis status |
|---|---|---|
| API 1 | `apps/api/src/services/joinRequestsService.js:120` | Not verified; no fresh scan |
| API 2 | `apps/api/src/services/joinRequestsService.js:216` | Not verified; no fresh scan |
| API 3 | `apps/api/src/services/joinRequestsService.js:262` | Not verified; no fresh scan |
| API 4 | `apps/api/src/services/joinRequestsService.js:293` | Not verified; no fresh scan |
| API 5 | `apps/api/src/services/joinRequestsService.js:299` | Not verified; no fresh scan |
| API 6 | `apps/api/src/services/notificationsService.js:44` | Not verified; no fresh scan |
| API 7 | `apps/api/src/services/notificationsService.js:58` | Not verified; no fresh scan |
| API 8 | `apps/api/src/services/teamsService.js:139` | Not verified; no fresh scan |
| API 9 | `apps/api/src/services/teamsService.js:144` | Not verified; no fresh scan |
| API 10 | `apps/api/src/services/usersService.js:144` | Not verified; no fresh scan |
| API 11 | `apps/api/src/services/usersService.js:150` | Not verified; no fresh scan |
| API 12 | `apps/api/src/services/usersService.js:247` | Not verified; no fresh scan |
| Legacy backend 1 | `apps/backend-prototype/controllers/hackathonController.js:216` | Not verified; outside the twelve API paths |
| Legacy backend 2 | `backend/controllers/hackathonController.js:319` | Not verified; outside the twelve API paths |

### Fresh-alert comparison checklist

- [ ] Confirm the CodeQL workflow run completed and its scanned commit SHA is
      the updated `nandhini-week6` / PR #41 head.
- [ ] Save the run URL, CodeQL Action/tool version, selected languages,
      `security-extended` suite, and redacted SARIF artifact.
- [ ] Compare each of the 12 API baseline locations and both legacy locations
      by rule ID, fingerprint, and current source location; record each as
      unchanged, moved, absent in the fresh result, or requiring triage.
- [ ] Investigate and record every new alert; separately review both legacy
      backend paths rather than treating them as part of the API review.
- [ ] Do not suppress alerts or mark them resolved from source inspection
      alone. Retain the old and new SARIF and have an independent reviewer
      approve the dispositions.

## Verification status (2026-12-19)

This section records the current checkout and PR #41 evidence. It does not
supersede the per-path baseline above or close any provider-side finding.

### Gitleaks and evidence

- On 2026-12-19, the local Gitleaks CLI and documented ignored binary were
  unavailable. No Gitleaks scan was run against the current working tree or
  any local/remote branch ref; no current-scan pass or absence of new findings
  is claimed.
- `.github/workflows/ci.yml` runs Gitleaks for pull requests targeting `main`
  or `develop`, checks out with `fetch-depth: 0`, and invokes
  `gitleaks detect --source . --redact --verbose`. PR #41 is covered when its
  remote head is updated and the PR check runs. The local uncommitted changes
  cannot be included until they are pushed under the repository's normal
  review process; no commit or push was made for this verification.
- PR #41's full-history Gitleaks job (run 137, commit
  `5aa77577778b46e487d48bbe22d591d0e07b62d6`, Gitleaks 8.28.0) failed with
  nine historical matches:
  - `security-audit/evidence/manual-tests.json:91` — `jwt`
  - `security-audit/evidence/manual-tests.txt:38` — `jwt`
  - `security-audit/evidence/wapiti-ep1.json:563` — `jwt`
  - `security-audit/evidence/seed.json:20`, `:26`, `:32` — `jwt`
  - the same three `seed.json` lines — duplicate `generic-api-key` rule hits
    on JWT-shaped values, not three additional provider keys.
- The four unique JWTs were expired when reviewed. Current copies are
  redacted, but the historical Git matches remain in run-137 history.
- Separate archived evidence reports one historical `data_importer/.env:1`
  match containing a Brabble API key and MongoDB URI. The old commit is not
  an ancestor of the currently listed remote branch tips, but cached,
  unreachable, or unlisted refs were not verified.
- Tracked audit evidence/report home-root prefixes were redacted. The current
  dirty worktree has **not** received a complete Gitleaks scan; the failed
  remote run scanned the earlier pushed SHA, not these local edits.
- All 58 tracked evidence/report files were readable as UTF-8 during this
  review. The 18 JSON/SARIF documents and 2 JSONL artifacts parsed successfully
  after redaction; this validates file readability, not secret absence.
- Thirteen screenshots were visually reviewed. They show audit/demo UI data;
  no EXIF or GPS tags were present. Mock-like profile fields remain subject
  to independent provenance review. Audit-log IP/user-agent retention was
  not re-reviewed against any live database.
- A bounded literal scan of tracked evidence and reports found no confirmed
  public-routable IP addresses. Initial regex matches were browser/tool version
  strings and artifacts of scanning serialized JSON as one line; context
  review excluded them. Local test endpoints remain in the evidence.
- Email-like values in Gitleaks metadata, the test-sender report line, and
  Trivy author/committer metadata were redacted while preserving the records.
  Three seed-fixture addresses and public vendor-license contact text remain.
  Do not treat this as a complete PII review.

### CodeQL

The workflow at `.github/workflows/codeql.yml` was statically inspected and
its YAML parsed with `js-yaml`:

- push trigger covers all branches, including `nandhini-week6`;
- pull requests targeting `main` or `develop` are included, so PR #41 is in
  scope;
- JavaScript/TypeScript and GitHub Actions are selected, covering API and
  legacy-backend paths in the full repository checkout; no path filters are
  configured;
- `security-extended` is configured, with read-only repository permissions
  and job-scoped `security-events: write`.

The workflow is untracked in this worktree and absent from the current remote
PR commit. GitHub has not executed it. The original SARIF contains 14
`js/sql-injection` alerts: the 12 API locations in the preceding table and
the two legacy locations listed there. All 14 remain unverified against a
fresh analysis; the API source review is not a CodeQL closure result.

### Docker

Static inspection on 2026-12-19 found Docker unavailable (`docker` CLI not
installed). `.dockerignore` excludes `.env`, `.env.*`, `.env.mongo`, common
secret/credential filenames and directories, SSH/AWS directories, private-key
extensions (`.pem`, `.key`, `.p8`, `.ppk`, `.priv`, `id_rsa*`,
`id_ed25519*`, `id_ecdsa*`), and common certificate/keystore extensions
(`.crt`, `.cer`, `.der`, `.csr`, `.jks`, `.p7b`, `.p7c`, `.p12`, `.pfx`,
`.keystore`). No matching key/certificate files were present in the repository
at inspection time. `data_importer/.env` is covered by the recursive `.env`
rule; its ignored local file was not opened.

The root build context is required for workspace manifests. Dockerfile source
uses only `COPY` (no `ADD`): package manifests are copied into the dependency
stage, then dependencies, the root manifest, and `apps/api` are copied into
the runner. `.dockerignore` applies to those context copies; Compose files and
`.env.mongo` are not copied. The Dockerfile has no `ARG` and only sets
`NODE_ENV=production` with `ENV`. Compose injects `.env` / `.env.mongo` at
container runtime; `MONGO_APP_PASSWORD` is interpolated into the API
`MONGODB_URI` at runtime and the Mongo root password is supplied only to the
Mongo service. These are not Dockerfile build arguments or image-layer
instructions, but runtime environment values may be visible to users with
Docker daemon access.

Render's blueprint uses the Node runtime rather than this Dockerfile and marks
provider secrets `sync: false`; no production deployment configuration was
changed.

These are static findings only. A clean API image build, actual build-context
inspection, image filesystem inspection, and image history/layer inspection
remain pending until Docker is available. Do not treat image-layer exposure
as verified.

### Current CI and unresolved closure evidence (2026-12-19)

The latest remote PR #41 checks inspected are backend pass, frontend pass,
Vercel preview pass, and Gitleaks fail. No CodeQL check exists for the pushed
SHA. Local API lint passed; after fixing reminder index readiness, the focused
calendar/reminder suite passed 16/16 and the complete API suite passed 210/210.
A real provider auth check, credential rotation/rejection, backup/restore
drill, Docker image scan, and independent audit-evidence signoff remain
pending.

Do not mark `DB-01`, `SEC-01`, or `PRIV-01` fully resolved until the required
provider-side and independent evidence is attached.

To obtain current evidence, after the owner authorizes publication, include
this workflow with the remediation changes in PR #41 and update the
`nandhini-week6` head. The push should trigger analysis; alternatively select
the CodeQL workflow in GitHub Actions and manually dispatch it for that branch
once the workflow is also present on the default branch. Before then, the push
trigger is the available route. Confirm the run's scanned SHA matches the
intended head, then complete the checklist above. Do not treat source-level
review or the earlier CI run as CodeQL verification.
