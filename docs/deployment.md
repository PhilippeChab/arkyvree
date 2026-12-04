# Deployment

Arkyvree runs on **Fly.io** as two apps sharing one `Dockerfile`. CI handles build, test, and deploy on push to `main`.

This is the hosted instance's deployment. To run Arkyvree on your own server, see [self-hosting.md](./self-hosting.md):
its image, `docker/Dockerfile`, holds the server, the worker and PostgreSQL in one container.

## Topology

| App | Purpose | Public? | Scaling |
|---|---|---|---|
| `arkyvree` | Hono API + WebSocket + static client | Yes, `rpg.arkyvree.com` via Cloudflare | `suspend` on idle, `min = 0` |
| `arkyvree-worker` | graphile-worker (PDFs, email, cron) | No — Flycast only | `stop` on idle, `min = 0` |

Why two apps: the worker is Flycast-only so it never has a public attack surface, and queued PDF and email tasks execute outside the web process. Public shared-sheet PDF requests still render in the web process. Shared `Dockerfile` uses build targets (`web`, `worker`) so deps + build stages cache across both.

## Waking the worker

graphile-worker runs in the worker app. Jobs are enqueued from the web process with `addJob` (`server/database/jobQueue.ts`, a `SELECT graphile_worker.add_job(...)`; `pingWorker` in `server/queue.ts` wakes the worker). Enqueue-only is enough to queue a job, but it won't run while the worker is stopped. After every `add_job`, the web process calls `pingWorker()` (`server/queue.ts`) which does a fire-and-forget `fetch` to `http://arkyvree-worker.flycast:8001/health`. Fly Proxy routes the request, wakes the machine, graphile-worker polls and picks up the pending job.

`WORKER_FLYCAST_URL` env var controls the ping target. Unset in local/test → `pingWorker()` no-ops.

Scheduled jobs (`crontab` in `server/jobs/runner.ts`: the cleanup daily at 04:00, the blob sweep hourly) only fire while the worker runs, and nothing wakes it for them. Each schedule backfills its last missed run (`?fill=1d`, `?fill=1h`), so a worker woken for any job also runs the cleanup or sweep that came due while it was stopped.

## Suspend vs stop

- **Web uses `suspend`** (memory snapshot, ~200ms wake). Users wait on web, so cold-start speed matters. WS LISTEN client and DB pool both have reconnect logic for the stale-socket problem that suspend/resume produces.
- **Worker uses `stop`** (full VM destroy, ~2-3s wake). graphile-worker's internal LISTEN client has wedged in testing after suspend/resume — reconnect fires but polling doesn't actually resume. `stop` avoids the problem by booting a fresh process every time.

Worker wake is internal (Flycast ping from web), so the 2-3s cost is invisible to users.

## First-time setup

Bootstrap a fresh deployment.

```sh
# 1. Create both apps in the same org
fly apps create arkyvree --org personal
fly apps create arkyvree-worker --org personal

# 2. Allocate a private IPv6 on the worker for Flycast routing.
#    Without this, arkyvree-worker.flycast won't resolve and pingWorker()
#    silently fails — jobs queue but the worker never wakes.
fly ips allocate-v6 --private -a arkyvree-worker

# 3. Set secrets on both apps (full list under "Environment variables")
fly secrets set <KEY>=<VALUE> ... -a arkyvree
fly secrets set <KEY>=<VALUE> ... -a arkyvree-worker

# 4. First deploy — web gets public IPs auto-allocated from [[services]]
fly deploy --remote-only --config fly.web.toml --app arkyvree
fly deploy --remote-only --config fly.worker.toml --app arkyvree-worker

# 5. Scale each app to 1 machine. Fly creates 2 by default for HA on first
#    deploy — overkill at our volume and doubles the cost. Reversible later.
fly scale count web=1 -a arkyvree --yes
fly scale count worker=1 -a arkyvree-worker --yes

# 6. Import the Cloudflare Origin CA cert for the custom domain. Generate it
#    in Cloudflare first — full flow under "Custom domain". Not `fly certs
#    add`: ACME can't renew behind the proxy.
fly certs import rpg.arkyvree.com --fullchain origin-cert.pem --private-key origin-key.pem -a arkyvree

# 7. Create the CI deploy token, save as FLY_API_TOKEN repo secret
fly tokens create deploy -o personal
```

After the Fly side is up:

- **Resend sending domain** — add `arkyvree.com` in the Resend dashboard, copy the printed DNS records (SPF on `send`, DKIM on `resend._domainkey`, MX on `send`, DMARC on `_dmarc`) into Cloudflare DNS-only.
- **Custom domain DNS** — Cloudflare records for `rpg.arkyvree.com`. See "Custom domain" below.

> **Gotcha**: `fly apps create` is the low-level "make me an empty app" command — it doesn't allocate IPs, configure Flycast, or set up secrets. `fly launch` does more of this automatically by reading the toml, but with two apps sharing one Dockerfile we create each app explicitly and handle the rest manually. Step 2 (private IPv6 allocation) is the one easy to miss — the symptom is jobs accumulating in `graphile_worker._private_jobs` while the worker stays stopped, with no error in any log.

## Configuration

```text
fly.web.toml        # web app config, build_target = "web"
fly.worker.toml     # worker app config, build_target = "worker"
Dockerfile          # shared; two final stages: web and worker (docker/Dockerfile is the self-hosted image's)
```

Both configs use `primary_region = "iad"` to match US-East Neon.

### Environment variables

Set via `fly secrets set -a <app>`. Same set on both apps unless noted. `server/environment.ts` lists every variable the server reads and what it's for; this table lists those set on Fly, its `FLY_SECRETS` (`tests/environment.test.ts` keeps the two in step).

| Name | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | both | Neon pooled connection |
| `DIRECT_DATABASE_URL` | both | Neon direct connection (no `-pooler`). Required for LISTEN/NOTIFY — pgbouncer doesn't support session features |
| `RESEND_API_KEY` | both | Email via Resend (see "Email" below) |
| `MAILER_FROM_ADDRESS` | both | Who email comes from, `Arkyvree <notifications@arkyvree.com>`; required in production (see "Email" below) |
| `SIGNING_SECRET` | web | Signs upload attachment tokens; required at startup |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL` | both | Attachment storage (Tigris) and cleanup: all five, or none to keep the files on disk (below) |
| `GOOGLE_CLIENT_ID` | web | Google sign-in |
| `APP_URL` | both | Email links + logo image (worker — `EmailLayout` reads it at render time), CORS allowed origin and OG meta (web), canonical-host redirect (web) |
| `WORKER_FLYCAST_URL` | web | `http://arkyvree-worker.flycast:8001/health` |
| `SENTRY_DSN` | both | Server/worker error reporting via Better Stack's Sentry-compatible ingest (unset = disabled) |
| `SENTRY_CLIENT_DSN` | web | Browser error reporting, injected into `window.__APP_CONFIG__` (unset = disabled) |
| `SENTRY_TRACES_SAMPLE_RATE` | both | Optional, defaults to `0` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | both | Better Stack OTLP ingest base URL (unset = metrics push disabled) |
| `OTEL_AUTH_TOKEN` | both | Better Stack OTLP source token (wrapped in `Authorization: Bearer ...` at runtime) |

### File storage

Uploads (avatars, portraits, campaign documents' files) go to one of two places, which the variables choose
(`server/storage/ObjectStorage.ts`):

- **An S3-compatible bucket**, with all five `S3_*` variables set: this deployment's (Tigris). A browser uploads an avatar
  or a portrait straight to the bucket through a presigned link, and reads it from `S3_PUBLIC_URL`.
- **The server's disk**, with none of them: the files are kept under `STORAGE_PATH`'s `files` folder, which production
  must set (`/storage` in the single-container install; `.storage` in the repo otherwise). The app takes a browser's
  upload at a link it signs (`PUT /files/<key>?…`, with `SIGNING_SECRET`: its type and the size it may hold, for
  5 minutes, and only while its blob still waits for its file), checks its bytes are an image the app takes, writes it
  where no file is yet, and serves the files at `/files/<key>` (`DiskStorageBackend`).

**Disk storage needs one host:** the web process and the worker must read and write the same folder (the worker's
hourly sweep deletes files there), and only one web instance may serve it. That's the single-container install, where
both run in one container on one volume. A deployment like this one, the web app and the worker as separate Fly apps
(whose volumes can't be shared) that may scale to several machines, uses S3.

The server and the worker refuse to start with some S3 variables set and not the others, naming those missing, and in
production with none of them and no `STORAGE_PATH`: losing the S3 secrets never quietly moves the files to a machine's
own disk. Either way, a stored file is read by whoever has its key, which holds its blob's random id, and never changes:
a public bucket serves it so, and `/files/<key>` too, a file other than a PDF under `Content-Security-Policy: sandbox`.
A campaign document's file is only ever handed out through its document's route, which asks who may read it.

## Custom domain

`rpg.arkyvree.com` → Fly via Cloudflare, proxied (orange cloud) with SSL/TLS mode **Full (strict)**.

Origin TLS is a **Cloudflare Origin CA certificate**, not Let's Encrypt. This is deliberate — read the gotcha below before changing it.

1. Cloudflare → **SSL/TLS → Origin Server → Create Certificate**. Cover `arkyvree.com`, `*.arkyvree.com`, `rpg.arkyvree.com`; validity **15 years**. The private key is displayed once — copy both PEM blocks before leaving the page.
2. `fly certs import rpg.arkyvree.com --fullchain origin-cert.pem --private-key origin-key.pem -a arkyvree`
3. Add the `_fly-ownership` TXT record Fly prints, as a **DNS-only** record. This is how Fly verifies domain ownership when it can't reach the origin through the proxy.
4. A + AAAA records → the Fly IPs, **proxied (orange cloud)**
5. SSL/TLS mode → **Full (strict)**. Origin CA certs are built for strict mode; `Flexible` causes a redirect loop against `force_https` in `fly.web.toml`
6. Delete the local PEM files — the private key belongs in the password manager, not the repo

The current cert expires **2041-07-22**. Nothing renews it and nothing will warn you.

> **Gotcha**: ACME/Let's Encrypt (`fly certs add`) does not survive behind Cloudflare's proxy. It issues fine while records are gray-clouded, then silently fails every renewal once they go orange — Cloudflare intercepts HTTP-01 challenges, and DNS-01 collides with Cloudflare Universal SSL's own hidden `_acme-challenge` TXT records. The existing cert keeps working for its full 90-day life, so nothing looks wrong: CI stays green, logs stay clean. On expiry day Fly drops the hostname from its SNI map and Cloudflare starts returning **525 SSL handshake failed**. This took production down on 2026-07-26, roughly 90 days after the domain was first set up in late April. Origin CA removes the renewal cycle entirely.

Leave any previously-added ACME cert registered as a fallback. Fly serves the custom cert as primary and falls back to ACME automatically, which matters if the records are ever gray-clouded — Origin CA certs are trusted only by Cloudflare, so a browser reaching Fly directly will reject them.

WebSocket works through Cloudflare's proxy. The 30s client-side ping heartbeat keeps connections inside Cloudflare's ~100s idle kill window.

### Canonical-host enforcement

Fly has no toggle to disable the default `*.fly.dev` hostname, so a Hono middleware in `server/routers/application.ts` 301-redirects any request whose `Host` header doesn't match `new URL(APP_URL).host` to the canonical origin. Search engines consolidate authority at the custom domain instead of splitting it across both URLs. `/health` is exempt so Fly probes still pass, and the middleware only activates in production (`NODE_ENV=production`, with `APP_URL` set).

## Email

Production needs a way to send email: the server and the worker each refuse to start without one, naming both ways and their variables (`findEmailSetupProblem`, `server/emails/delivery.ts`), and say in their first log line which one they use:

- **Resend**, in production, when `RESEND_API_KEY` is set: this deployment's. It wins over an SMTP server set as well, which the log says.
- **An SMTP server**, when `SMTP_ADDRESS` (ONCE's name for it) or `SMTP_HOST` (development's Mailpit) is set: its port `SMTP_PORT` (587 in production unless set, 1025 elsewhere), its user `SMTP_USERNAME` and `SMTP_PASSWORD` (both, or neither for a server that takes no sign-in), and its TLS `SMTP_TLS`: `implicit` (port 465's default), `starttls` (required, production's default), or `none` (a relay that speaks no TLS).

Settings that can't work stop either process as it starts, in production or not: an SMTP port, user, password or TLS mode with no server, a user without its password, a TLS mode that isn't one. Development without Mailpit (`SMTP_HOST` unset) warns and sends nothing. A production worker that finds no way to send fails the job, which is retried and reported, rather than dropping the email.

Email comes from `MAILER_FROM_ADDRESS` (`Name <address>` or an address): this deployment's is `Arkyvree <notifications@arkyvree.com>`. Production has no default, so a self-hosted install never sends as this site: without it, either process stops as it starts (the self-hosted image shows its email setup page instead). Development's email to Mailpit comes from `Arkyvree <arkyvree@example.com>` unless it's set.

## CI/CD

One workflow per concern, in `.github/workflows/`:

| Workflow | Runs on | Jobs |
|---|---|---|
| `lint.yml` | PR, called by Deploy | `Lint`: TypeScript (`bun check`), oxlint and the formatting (`oxfmt --check`) |
| `build.yml` | PR, called by Deploy | `Build`: the production build and the compiled PDF smoke check |
| `api-tests.yml` | PR, called by Deploy | `API Tests (shard n/3)` when Deploy calls it, `API Tests (changed, shard n/3)` and `API Tests (changed)` on a PR |
| `e2e.yml` | PR, called by Deploy | `E2E (shard n/3)` |
| `deploy.yml` | push to main | the four above, `Main's head`, then `Deploy`: the web app, then the worker |
| `app-image.yml` | PR touching the image, a `v*.*.*` tag | `App Image`: builds the self-hosted image and starts it once; on a tag, `Publish`: pushes it to `ghcr.io/philippechab/arkyvree` for amd64 and arm64, as the version and `latest` |
| `backup.yml` | Sundays 07:00 UTC, or by hand | `Backup`: copies the production database to a private bucket (see "Backups" below) |

- A push to main runs only `deploy.yml`, which calls the four check workflows (`workflow_call`) and needs them: a deploy never uses a green result from another branch or commit. When a check fails, **Re-run failed jobs** re-runs it and deploys once it passes, as long as main is still at that commit (a re-run checks it again). A `Deploy` shown as cancelled gave its place in the queue to a newer commit's: don't re-run it. `Main's head` skips the deploy of a commit main has moved on from, before it queues, so re-running an older push never deploys it over a newer one nor takes the newer one's place in the queue: if the newer one fails its checks, nothing deploys until a fix lands on main. To roll back, redeploy both apps from the same earlier commit: `fly releases -a <app> --image` lists each app's images, `fly deploy -a <app> --config <its fly.*.toml> --image <image>` deploys one. The database stays migrated: migrations don't run backwards
- The check workflows run in parallel. A new push to a PR cancels its previous runs; each push runs to the end
- API tests split by trigger:
  - **Push** → sharded 3× via `bun test --shard` (matrix jobs in parallel)
  - **PR** → sharded 3× too, via `bun test --changed=origin/<base> --shard`: only the tests affected by the diff, split across the shards (a shard left with none passes). Most PRs affect most of the suite, which one job took ~6 minutes to run in turn. `API Tests (changed)` passes once every shard has
- Both API test commands run every `*.test.ts` under `tests/` (the Playwright specs are `*.e2e.ts`, so they're left out). Dependencies are installed from the frozen lockfile.
- E2E: the suite sharded 3×, each shard building the client and copying the e2e template (made by `bun test:db:reset`) for its own server (`bunx playwright test --shard`), on the Google Chrome the runners come with (no browser to install). A failing shard uploads its Playwright report
- `Deploy` deploys the web app (`fly.web.toml`, whose release command migrates the database), then the worker (`fly.worker.toml`), so the worker's code never runs before its migrations; a web deploy that fails stops it before the worker. One deploy runs at a time
- The release command (`migrate-bin`) also installs and migrates graphile-worker's own schema (`runMigrations`). A graphile-worker upgrade's schema migrations therefore run there, while the old worker is still up until its own deploy follows: read the upgrade's notes for a migration the old worker can't run beside
- Branch protection should require, by job name on the PRs' own runs, `Lint`, `Build` and `API Tests (changed)` (and the `E2E` shards to gate merges on them). A PR that breaks a check only required by Deploy merges, then blocks the next release

`FLY_API_TOKEN` must be at **repository-level** secrets (Settings → Secrets and variables → Actions → Repository secrets). The deploy job doesn't declare an `environment:`, so environment-scoped secrets won't be visible.

Create a token: `fly tokens create deploy -o personal`.

## Backups

What gets the database back after a mistake:

| Mistake | What recovers it |
|---|---|
| The Neon project deleted | Neon keeps a deleted project 7 days and recovers it whole, its branches, settings and connection strings included: the Console's **Projects** page, the banner's **Manage**, then **Recover** |
| Data changed or deleted by mistake, noticed within the history window (6 hours on Neon's Free plan, 1 day by default on a paid one) | Neon's instant restore puts the production branch back to a time before it: select `main` in the Console, then **Postgres database** → **Backup & Restore** → **Restore from history** |
| Noticed later, or the Neon project gone for good | The weekly backup, below |

`backup.yml` runs `scripts/ops/backup-database.sh` every Sunday: a `pg_dump` of production (its custom format, about 7 MB in December 2026) into a private bucket, as `backups/weekly/arkyvree-<UTC time>.dump`. **Run workflow** on the Actions tab makes a copy on demand, before a risky change, as `backups/manual/…`: the two kinds are kept apart, the newest 4 of each, so copies asked for never push the weekly ones out (4 weekly copies are a month). The script reads each dump back whole, its data included, before it uploads it, and removes an older copy only once the new one is in the bucket at its full size: a run that fails, its bucket listing included, never leaves fewer copies.

- **Network transfer:** a dump reads the whole database out of Neon, about 46 MB a run (December 2026), which counts toward the Free plan's 5 GB a month.
- **The run's log is public**, as the repository is: a failed dump's error shows `<host>` and `<user>` in place of the database's.
- **A failed run** emails the person who created the workflow, or the last one to change its schedule (GitHub's rule for scheduled workflows).
- **GitHub disables a public repository's scheduled workflows** after 60 days without activity in it: the Actions tab re-enables it.
- **The dump's PostgreSQL** is `postgres:18-alpine`'s: `pg_dump` refuses a server newer than itself, so a Neon upgrade to PostgreSQL 19 fails the run until the image follows.

Its five repository secrets (Settings → Secrets and variables → Actions → Repository secrets), whose values `.env.production` keeps too:

| Secret | Value |
|---|---|
| `BACKUP_DATABASE_URL` | Production's direct connection: `DATABASE_URL` without `-pooler` in its host (Neon's advice for `pg_dump` and `pg_restore`: never through the pooler) |
| `BACKUP_S3_BUCKET` | The backups' bucket: its own, private, never the attachments' (`fly storage create -n arkyvree-backups -o personal`, without `--public`) |
| `BACKUP_S3_ENDPOINT` | The bucket's S3 endpoint, as `fly storage create` prints it |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | The bucket's keys, as `fly storage create` prints them |

To restore a copy, into an empty database (a new Neon project or branch, or a local PostgreSQL 18):

```bash
# With the bucket's endpoint and keys in AWS_ENDPOINT_URL, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and AWS_DEFAULT_REGION=auto
aws s3 ls --recursive s3://arkyvree-backups/backups/
aws s3 cp s3://arkyvree-backups/backups/weekly/arkyvree-<UTC time>.dump arkyvree.dump
pg_restore --no-owner --no-privileges --exit-on-error -d "<the empty database's URL>" arkyvree.dump
```

Then point both apps' `DATABASE_URL` and `DIRECT_DATABASE_URL` at it (`fly secrets set -a <app>`), which restarts them. A copy holds every user's data: keep it off shared machines, and delete a downloaded one once it's loaded.

## Logging

`console.*` is replaced at startup with synchronous `fs.writeSync` to stdout/stderr (`server/log.ts`). This prevents Bun's default pipe-buffering from dropping trailing lines on VM shutdown.

**Known caveat**: logs emitted in the first ~1-1.5s of a cold boot can still be dropped. Fly's Vector collector doesn't ingest immediately on process start. Nothing app-side fixes this — it'd require a log drain (Better Stack / Axiom) to cover. Currently accepted.

**Source of truth for job success is the database, not the logs.** A PDF's `account.exports` row is stored as it's queued, `pending`: once its `status` is `ready`, the PDF was generated, regardless of whether you see the completion log (`failed` once the job gave up on it). The deploy workflow deploys the web app first, its release command migrating the database, then the worker: the new worker writes columns the migration adds. In the minutes between the two, the old worker still runs the jobs the new web app queues. It ignores the export a job names and stores a ready one of its own, which its `pdfReady` notification names, so the app's download works; the pending export the request stored reads `failed` once that job is gone (`ExportsService` reads an export whose job is gone as lost). A PDF requested through `/v1` in that window is asked for again.

## Debugging

```sh
# Machine state (started / stopped / suspended)
fly machine list -a arkyvree
fly machine list -a arkyvree-worker

# Live logs
fly logs -a arkyvree
fly logs -a arkyvree-worker

# Force-wake a stopped worker
fly machine start <id> -a arkyvree-worker

# Check deployed image / commit
fly image show -a arkyvree-worker    # look for GH_SHA label

# Inspect queue state (requires .env.production DATABASE_URL)
# - pending jobs: SELECT * FROM graphile_worker._private_jobs
# - queue locks: SELECT * FROM graphile_worker._private_job_queues
# - recent exports: SELECT id, user_id, status, file_name, expires_at FROM account.exports ORDER BY created_at DESC
```

### Common issues

- **Worker woke but job isn't processed** — graphile-worker's LISTEN client wedged post-suspend. We use `stop` on the worker to prevent this; if it happens, `fly machine restart <id>` clears it. If it happens frequently, verify the worker is on `stop` not `suspend`.
- **WS updates not delivered to client** — check `[ws] Broadcast listener started` appears in web logs. If only `[ws] Heartbeat failed` appears without a reconnect log, the LISTEN client wedged. See `server/websockets/BroadcastListener.ts` heartbeat + scheduleReconnect path.
- **Deploy fails with "no access token available"** — `FLY_API_TOKEN` isn't reachable from the deploy job. Check it's at repo-level, not environment-level.
- **Cloudflare 525 SSL handshake failed** — Cloudflare can't complete TLS to the origin; the app itself is usually fine. Get the IP from `fly ips list -a arkyvree`, then compare two SNIs against it:
  ```sh
  echo | openssl s_client -connect <fly-ip>:443 -servername rpg.arkyvree.com
  echo | openssl s_client -connect <fly-ip>:443 -servername arkyvree.fly.dev
  ```
  A healthy origin negotiates a cipher; a broken one closes with `unexpected eof while reading` and `Cipher is (NONE)`. If `arkyvree.fly.dev` succeeds (Fly's own `*.fly.dev` cert) while the custom hostname fails, the origin cert for that hostname is missing or expired — check `fly certs list -a arkyvree`, not the app. `Verify return code: 21` against the Origin CA cert is expected: it isn't public-PKI, only Cloudflare trusts it.
- **Scale-to-zero not kicking in** — web uses `requests`-based concurrency; open WS connections don't block idle. But if any client is actively making HTTP requests (including the PWA checking for updates), the idle timer resets. Close the browser tab.
