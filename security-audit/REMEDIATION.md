# Security Remediation Record

## Secret exposure

A genuine Gitleaks scan of 332 commits reported 10 findings. The historical
inventory (values omitted) is:

| Location | Commit | Rule | Assessment |
|---|---|---|---|
| `security-audit/evidence/manual-tests.txt` | `cc07a9dd32f1` | JWT | Test/evidence fixture; uncertain whether copied from a live session |
| `security-audit/evidence/manual-tests.json` | `cc07a9dd32f1` | JWT | Test/evidence fixture; uncertain whether copied from a live session |
| `security-audit/evidence/wapiti-ep1.json` | `cc07a9dd32f1` | JWT | Captured HTTP evidence; likely test-session material, active-use status uncertain |
| `security-audit/evidence/seed.json` | `cc07a9dd32f1` | JWT (3 findings) | Synthetic audit seed/test identifiers/context; live status uncertain |
| `security-audit/evidence/seed.json` | `cc07a9dd32f1` | generic API key (3 findings) | Audit fixture/evidence context; genuine versus false-positive status uncertain |
| `data_importer/.env` | `27555afd1c5c` | generic API key | Potentially genuine Brabble API key; removed from the current tree and active-use status unknown |

No discovered value should be treated as resolved. Evidence in
`cc07a9dd32f1` has been redacted in the current tree, but Git history remains
unchanged. Provider/issuer and live status must be established by repository
owners without authenticating or probing with these values.

### Credential actions

- Prioritize rotation/revocation of the historical Brabble API key if the
  provider and key are confirmed active.
- Confirm JWT issuer/environment and revoke/rotate only if evidence JWTs came
  from a live application session. Synthetic audit fixtures need provenance
  confirmation rather than assumed external rotation.
- Confirm the provider and live status of generic API-key findings in
  `seed.json` before rotation.
- Do not authenticate with or probe external services using discovered values.
- Purging Git history is not recorded as completed. Shared-history rewriting
  and force-push require explicit repository-owner approval.

Evidence files must remain redacted; `.gitleaks.toml` contains no evidence
path allowlist.

## Dependency audit status

The jsdom development dependency was upgraded from 26.1.0 to 31.3.0. Its
current parse5 dependency path no longer contributes to the workspace audit;
web tests, lint, and build pass with the upgraded dev dependency. The remaining
workspace audit is rooted in the API's direct Cheerio 1.2.0 dependency:

- `@hackhub/api -> cheerio@1.2.0 -> cheerio-select@2.1.0 -> css-what@6.2.2`
- `@hackhub/api -> cheerio@1.2.0 -> cheerio-select@2.1.0/css-select@5.2.2 -> domutils@3.2.2`
- `@hackhub/api -> cheerio@1.2.0 -> parse5@7.3.0`,
  `parse5-htmlparser2-tree-adapter`, and `parse5-parser-stream`

No compatible upstream fix is available through Cheerio's currently installed
constraint: Cheerio 1.2.0 is the current release and its constraint graph
still resolves vulnerable css-what/domutils/parse5 ranges. `npm audit fix
--force` proposes an incompatible downgrade to cheerio@0.22.0 and was not run.
An upstream Cheerio release or compatible dependency-constraint update is the
available fix path; forcing overrides or downgrading would be unsafe.

## Working-directory secret inventory

The working-directory scan reports 16 findings in ignored local `.env` files.
No full values are recorded here:

- `apps/api/.env`: JWT signing secret, access-token signing secret,
  refresh-token signing secret, Cloudinary API secret, Google OAuth client
  secret, and CSRF secret.
- `server/.env`: access-token signing secret, refresh-token signing secret,
  Resend API key, Cloudinary API secret, Google OAuth client secret, and CSRF
  secret (the JWT signing secret is credential-like locally but was not among
  this scan's reported lines).
- `server-recovery/.env`: access-token signing secret, refresh-token signing
  secret, Resend API key, and Cloudinary API secret (the JWT signing secret is
  credential-like locally but was not among this scan's reported lines).

The Gitleaks report for `server/.env` and `server-recovery/.env` has 6 and 4
findings respectively. Local values are credential-like rather than obvious
placeholders, but provenance and active-use status require owner
confirmation. If these are deployed or reused credentials, rotate/revoke them
at JWT/session-secret owners and the relevant providers (Resend, Cloudinary,
Google OAuth). CSRF/JWT values are application secrets rather than provider
credentials and should be rotated wherever deployed copies rely on them.
These files are ignored and not tracked, but copies or deployments may remain
exposed.

### Proposed history cleanup

Exact affected commits include `27555afd1c5c` for `data_importer/.env` and
`cc07a9dd32f1` for the security evidence. Repository-owner approval is required
for a filter-repo rewrite of all affected branches/tags, followed by
coordinated pruning/re-cloning and revocation/rotation. The procedure should
be documented and tested before execution; this pass does not rewrite history.

## Legacy entrypoint

`apps/api/server.js` is retained as a compatibility entrypoint and now delegates
to `apps/api/src/server.js`, the canonical application entrypoint. This avoids
two divergent Express implementations while preserving older scripts that
invoke `server.js`.

## DAST

The ZAP job is meaningful only when `STAGING_BASE_URL` (and an approved
dispatch target) is configured. A configured target is validated as HTTPS,
same-origin, and approved before smoke testing and scanning. Repository
owners should configure the variable, restrict it to an authorized staging
origin, and run the workflow manually or on schedule. Pull-request runs
without a configured target remain skipped; to make DAST a required control,
repository owners should define a policy (for example scheduled/release DAST
plus required manual dispatch) rather than silently enabling scans of
arbitrary URLs.
