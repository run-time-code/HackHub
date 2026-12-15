# Security Remediation Review

**Review basis:** repository and workspace evidence available on 2026-12-13.

**Overall result:** Repository remediation is complete for repository-controlled
surfaces. Live provider execution remains externally dependent: this machine
has no MongoDB/Docker tooling or MongoDB, restore, or cleanup credentials. The
rotation and restore scripts fail closed and emit redacted evidence when
authorized operator credentials are available.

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
- Recommendation preference keys are strict and arbitrary keys are rejected.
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

## Validation

- `node --test apps/api/test/db-remediation.test.js`: 11 tests passed.
- `npm run lint --workspace @hackhub/api`: passed.
- `git diff --check`: passed.
