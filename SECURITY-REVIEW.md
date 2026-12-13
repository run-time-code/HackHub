# Security Remediation Review

**Review basis:** repository and workspace evidence available on 2026-12-13.

**Overall result:** Not all findings are resolved. Repository-side controls
exist for several areas, but provider-side and execution evidence is still
missing for the P0 database and credential findings.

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
| 1 | 🔴 CRITICAL | [apps/api/docs/db-security-operations.md](apps/api/docs/db-security-operations.md) | 48-65 | Provider-side database credential rotation and old-credential rejection remain unverified | 10/10 |
| 2 | 🔴 CRITICAL | [security-audit/reports/SECURITY_AUDIT_REPORT.md](security-audit/reports/SECURITY_AUDIT_REPORT.md) | 101 | Historical audit evidence identified an administrative database account (`atlasAdmin@admin`) | 9/10 |
| 3 | 🟠 HIGH | [apps/api/docs/db-security-operations.md](apps/api/docs/db-security-operations.md) | 27-32 | The 12 CodeQL database-query findings require rerun evidence and an operator-injection test matrix | 9/10 |
| 4 | 🟠 HIGH | [apps/api/docs/db-security-operations.md](apps/api/docs/db-security-operations.md) | 32-39 | Upload EXIF, signed-URL, retention, and deletion guarantees are incomplete | 9/10 |
| 5 | 🟠 HIGH | [apps/api/docs/db-security-operations.md](apps/api/docs/db-security-operations.md) | 48-77 | Test-database cleanup, PII minimization, retention evidence, and screenshot redaction remain incomplete | 9/10 |
| 6 | 🟠 HIGH | [apps/api/scripts/backup-restore-drill.sh](apps/api/scripts/backup-restore-drill.sh) | 4-30,75-84 | A restore script exists, but no completed restore or provider separation evidence is recorded | 9/10 |
| 7 | 🟡 MEDIUM | [apps/api/controllers/adminHackathonController.js](apps/api/controllers/adminHackathonController.js) | 151-160 | Audit records may remain marked unsuccessful without a status code when a sponsorship update throws | 8/10 |
| 8 | 🟡 MEDIUM | [apps/api/test/hackathons.test.js](apps/api/test/hackathons.test.js) | 435-458 | Sponsorship tests omit anonymous access, CSRF-less requests, invalid IDs, and complete failure coverage | 9/10 |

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
- Recommendation preference keys are strict and arbitrary keys are rejected.
- The duplicate API entrypoint applies CSRF protection to admin mutations.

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

## Validation

- `node --test apps/api/test/db-remediation.test.js`: 5 tests passed.
- `npm run lint --workspace @hackhub/api`: passed.
- `git diff --check`: passed.
