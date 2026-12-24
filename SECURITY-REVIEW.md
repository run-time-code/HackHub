# Security Remediation Review

**Review basis:** local worktree and GitHub PR #41 checks inspected on
2026-12-19.

**Overall result:** Open. Repository controls are present, but Gitleaks failed
on historical findings, no fresh CodeQL analysis or Docker image inspection
has run, and provider-side rotation/restore evidence is still pending. This
review does not close `DB-01`, `SEC-01`, or `PRIV-01`.

## Summary

This review covers database remediation findings only:
`DB-01`, credential rotation, `PRIV-01` database-side controls, database query
operator injection, token storage, upload metadata and retention, and
backup/restore.

Repository-side controls for `DB-01` and credential rotation are implemented,
but provider-side rotation and evidence collection remain operator
responsibilities.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🔴 CRITICAL | [apps/api/scripts/rotate-mongo-app-user.js](apps/api/scripts/rotate-mongo-app-user.js) | 40-140 | Live provider rotation and old-credential rejection evidence must be captured by an authorized operator | 10/10 |
| 2 | 🔴 CRITICAL | [security-audit/reports/SECURITY_AUDIT_REPORT.md](security-audit/reports/SECURITY_AUDIT_REPORT.md) | 101 | Historical secret/administrative-account evidence requires provider credential rotation | 9/10 |
| 3 | 🟠 HIGH | [apps/api/docs/db-security-operations.md](apps/api/docs/db-security-operations.md) | 27-32 | CodeQL rerun and raw result retention remain external CI evidence | 9/10 |
| 4 | 🟠 HIGH | [apps/api/scripts/backup-restore-drill.sh](apps/api/scripts/backup-restore-drill.sh) | 4-30,75-84 | Completed restore and provider separation evidence requires live isolated MongoDB endpoints | 9/10 |
| 5 | 🟡 MEDIUM | [apps/api/controllers/adminHackathonController.js](apps/api/controllers/adminHackathonController.js) | 151-160 | Sponsorship failure auditing is now recorded with status 500 | 8/10 |
| 6 | 🟡 MEDIUM | [apps/api/test/hackathons.test.js](apps/api/test/hackathons.test.js) | 435-458 | Sponsorship tests now include anonymous, CSRF-less, 404, 200, and simulated 500 behavior | 9/10 |

## Resolved in repository

- MongoDB local Compose authentication and loopback-only host exposure are
  configured.
- The application URI uses a dedicated `hackhub_app` user with
  `readWrite` only on `hackhub`.
- API startup fails closed when no MongoDB URI is configured.
- A rotation script can provision or update the app user, verify the exact
  role, verify denied cluster database listing, check unauthenticated access,
  reject the old credential, and revoke the old user only after checks pass.
- Refresh/reset/verification token storage and rotation are implemented.
- User preferences remain backward-compatible `Mixed` data so existing and
  unknown keys are preserved; known profile inputs are validated. No
  production migration was run.
- The duplicate API entrypoint applies CSRF protection to admin mutations.
- Sponsorship mutations now record 500 audit outcomes when database updates
  fail, and tests cover 401, 403, 404, 200, and simulated 500 behavior.
- Avatar metadata is stripped with Sharp before Cloudinary storage, and
  replaced/removed avatars are invalidated and erased.
- Operator-injection, restore-manifest, test-database cleanup, and
  metadata-stripping guards have focused regression tests.

## Provider-side actions still required

The following cannot be resolved solely in repository code:

1. Rotate every historically exposed database credential.
2. Create and deploy the least-privilege database application user.
3. Revoke the old credential and verify that it is rejected.
4. Review provider access logs for the exposure window.
5. Restrict database ingress to the application network or approved allowlist.
6. Secure or delete test databases and record authorization for cleanup.
7. Run and retain a redacted backup/restore drill.
8. Separate production, staging, and restore credentials and endpoints.

Run the repository rotation check with:

```bash
npm run mongo:rotate-app-user --workspace @hackhub/api
```

The script requires redacted operator-provided URIs and credentials through
environment variables and never prints them. Revocation requires
`--revoke-old`, plus old and unauthenticated verification URIs.

## Previously recorded validation

The following results were recorded before the current 2026-12-18 review and
do not validate the current dirty worktree:

- `node --test apps/api/test/db-remediation.test.js`: 11 tests passed.
- `npm run lint --workspace @hackhub/api`: passed.
- `git diff --check`: passed.

## Current verification status (2026-12-19)

| Area | Status | Evidence / limitation |
|---|---|---|
| API tests and lint | API lint passes. The complete API suite passed all 210 tests after the reminder startup-index race fix. | Focused `calendar-reminders-saved.test.js` passed 16/16; the full suite passed 210/210 on the latest run. |
| Gitleaks | Historical remote CI scan failed; current dirty worktree and local refs have not been scanned. | Local CLI is unavailable. PR #41 check on `5aa77577778b46e487d48bbe22d591d0e07b62d6`, run 137, Gitleaks 8.28.0, full-history checkout. Nine historical matches: six JWT-rule hits across four expired tokens and three duplicate `generic-api-key` hits on seed JWT-shaped values. |
| Archived secret finding | Open pending provider action and history-retention review. | Archived evidence reports a Brabble API key and MongoDB URI in historical `data_importer/.env:1`; validity/rotation unverified. |
| Evidence redaction | Local home-root prefixes and email-like scanner/report metadata were redacted in tracked evidence and reports; sample UI screenshots were visually reviewed. | All 58 tracked evidence/report files are readable as UTF-8; 18 JSON/SARIF documents and 2 JSONL files parse successfully. Screenshot data is demo/audit-test content with no EXIF/GPS metadata; the real-world identity of mock-like profile details has not been independently confirmed. Context review found no confirmed public-routable IP literals. Three seed-fixture addresses and public vendor-license contact text remain; a complete person-level PII classification was not performed. |
| CodeQL | Static workflow inspection only; no fresh run. | `.github/workflows/codeql.yml` is untracked locally and absent from PR #41's remote commit. Original SARIF has 14 SQL-injection alerts (12 API and 2 legacy); none can be marked resolved from source review alone. |
| Docker | Static inspection only; Docker is unavailable. | `.dockerignore` excludes environment files and common secret/key files; Dockerfile COPY paths do not intentionally copy Compose files. No clean image build or layer inspection was possible. |
| Provider / restore | Pending live operator evidence. | No provider credentials were changed, no production database was accessed, and no separate-endpoint restore drill was run. |

`PRIV-01` remains open pending independent review of historical evidence,
audit-log IP/user-agent retention, mock-profile provenance, and GitHub's
unreachable/cached history. `SEC-01` remains open until all affected provider
credentials are rotated and old credentials are verified rejected by an
authorized operator.
