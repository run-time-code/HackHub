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
- User profile preference fields are explicitly typed and reject extra keys.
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
   MongoDB endpoints and a disposable, isolated non-production target. Keep
   the checksum, collection-count comparison, operator, date, and restore
   result; protect the archive as sensitive data and follow the approved
   retention/deletion policy.
7. Review and redact historical audit evidence/screenshots for secrets,
   tokens, local paths, and real PII. Re-run the approved secret scanner and
   attach only redacted output. This repository change does not clean Git
   history or purge provider-side records.
8. Execute `npm run mongo:cleanup-test-db --workspace @hackhub/api` against an
     explicitly named test database only. Set `MONGO_TEST_CLEANUP_URI`,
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
```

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
still authenticates. Revocation is never possible until both verification URIs
and the old username are supplied.

The restore script refuses the same URI, database name, or MongoDB endpoint,
and requires `RESTORE_TARGET_CONFIRMATION=isolated-non-production`. The
endpoint check is a guardrail, not proof that two different hostnames map to
independent clusters; verify separation with the provider before running it.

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
