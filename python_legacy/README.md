# Historical Python compatibility library

These are original project implementations recovered from the repository's
historical Git tree `722e5a91`, not reconstructed API stubs. They support the
existing Python tests for simulation, DAG processing, wavelength encoding,
contract generation, validation, SQLAlchemy persistence and related utilities.
Original source notices are retained; this recovery makes no new licensing
claim and does not replace the project's applicable notices.

## Deliberate isolation

This directory is added to Python's import path **by pytest configuration only**.
It is not added to the website's Python worker path, authentication routes or
Node runtime. No historical dashboard, server entrypoint, admin seeder or
funded-wallet integration was restored.

Database helpers require **`LEGACY_DATABASE_URL`** explicitly and never fall back
to the application's `DATABASE_URL`. No database is initialized on import.
For deliberate standalone use, add this directory to `PYTHONPATH` yourself.

## No false-success effects

Historical task handlers contained print-and-return-success implementations.
Those have been replaced:

- Email uses SMTP, including TLS outside loopback. Success means the SMTP
  server accepted the message, not that someone read it.
- SMS and social tasks make actual HTTP requests to explicitly configured
  delivery adapters and require a returned acceptance ID. These are adapter
  submissions, **not direct Twilio/Twitter/LinkedIn integrations or proof of
  downstream delivery**.
- HTTP calls require an explicit origin allowlist, have connect/read timeouts,
  reject redirects and oversized responses, and do not inherit proxy/netrc
  credentials.
- Notifications and scheduled posts create private durable queue records.
  They return **queued**, not delivered/posted. This library does not start a
  recipient UI, scheduling daemon or campaign.
- Reports query real persisted simulation rows and write actual JSON, HTML or
  PDF files. Missing rows fail rather than generating a fictional report ID.
- Data transformations evaluate a bounded expression AST without Python
  `eval`, arbitrary function calls or attribute access.
- Unsupported operations or absent configuration raise errors. They never
  receive synthetic production success receipts.

Runtime configuration is intentionally absent by default. The relevant
non-secret settings are `LEGACY_TASK_OUTPUT_DIR`, `LEGACY_HTTP_ALLOWED_ORIGINS`,
`LEGACY_SMS_ENDPOINT`, `LEGACY_TWITTER_ENDPOINT`, `LEGACY_LINKEDIN_ENDPOINT` and
`LEGACY_SMTP_HOST` / `LEGACY_SMTP_PORT` / `LEGACY_SMTP_FROM` / `LEGACY_SMTP_TLS`.
Optional adapter tokens and SMTP login values belong in the secrets system,
not source control. No real provider credentials were requested or used for
the recovery tests. Do not expose this operator-configured library directly to
untrusted website requests without a separate authorization review.

## Verification

Run:

```sh
npm run test:python
```

The runner strips inherited application credentials, uses disposable SQLite
settings and a disposable Numba cache, and runs **all files under `tests/`**.
The fixtures reject external Python DNS/TCP connections. SMTP and HTTP tests
use actual local receivers with synthetic payloads and inspect the submitted
messages, requests, receipts and generated files. Local receiver tests are not
claims of live external service delivery.

The historical environmental mock oracle is explicitly a simulation source,
not sensor evidence. Wavelength encryption experiments and economic models
are compatibility/research code, not independently reviewed security, physical
hardware demonstrations or authorization to enable financial features.
