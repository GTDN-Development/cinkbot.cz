# Self-hosting Cinkbot

Use [the standalone stack](../compose.standalone.yaml) on one Docker host. It runs independently of the website, the development stack and cinkbot.cz. You need Docker Engine with a current Compose plugin and Buildx, a POSIX shell and OpenSSL. Run [the helper](../deploy/cinkbot) from a checkout of the release you want to operate. Node and pnpm run inside the build.

You can keep the included logo for your own installation. To offer a separate service, use your own name and visual identity. See the [brand rules](../BRAND.md) and [asset guide](brand/README.md).

## First start

```sh
./deploy/cinkbot init
./deploy/cinkbot build
./deploy/cinkbot up
./deploy/cinkbot ps
./deploy/cinkbot mail-check
curl -fsS http://127.0.0.1:5180/healthz
```

Open [Cinkbot](http://127.0.0.1:5180) and create an account. Enter the six-digit code from [Mailpit](http://127.0.0.1:5181) in the same browser. Mailpit captures verification codes, password resets, invitations, invoice emails and reminders by default. It does not forward them to customers. The local mailbox is disposable.

- `init` generates a private `.env.standalone` and refuses to replace it. Store a separate encrypted copy, especially `CINKBOT_AUTH_SECRET`. Keep the generated database passwords in hex format. PostgreSQL applies them when initializing an empty volume.
- `build` creates a single local image for the app, worker and migrations. With Buildx resource controls the build uses a quota of one CPU and 1800 MiB of memory. Older versions fall back to Compose build with the Docker host's limits.
- `up` waits for PostgreSQL and RustFS, applies Drizzle and Graphile Worker migrations, initializes the private bucket and starts the app and worker after Gotenberg is healthy. An exited migration service with code 0 is expected. Check `./deploy/cinkbot logs --tail 50 migrate app worker` for startup or delivery errors.
- `./deploy/cinkbot stop` stops containers and preserves both named volumes. Use `up` to resume. Never delete volumes to fix a migration error.

Gotenberg starts Chromium with the service to reduce the wait for the first PDF. If deploying the renderer separately, set [`CHROMIUM_AUTO_START=true`](https://gotenberg.dev/docs/configuration#chromium-auto-start) and retain `CHROMIUM_DISABLE_JAVASCRIPT=true`. Allow memory for the idle browser. Invoice issuance does not wait for PDF rendering.

The default project is `cinkbot-standalone`. Its volumes are `cinkbot-standalone_pgdata` and `cinkbot-standalone_assets`. To customize the project, configuration file or local image tag, export `CINKBOT_PROJECT`, `CINKBOT_ENV` (absolute path) or `CINKBOT_IMAGE` in the shell before running the helper. Keep these values consistent across commands and scheduled jobs. The default image is `cinkbot-local:standalone`. Avoid printing resolved Compose configuration in logs because it contains secrets.

## Health and worker alerts

`GET /healthz` checks PostgreSQL, the migration receipt and checksum required by this release, key invoice columns and the Graphile jobs view. It returns 503 while the schema is unavailable. The worker waits up to one minute for the same check before starting. Check the migration logs if it exits. App readiness remains independent of SMTP, PDF rendering and worker activity.

Monitor the combined worker logs across replicas. Each successful minute run of the recurring invoice scheduler emits a JSON `Worker tick` with its completion time and issued count, including idle runs. Configure an alert if no tick arrives for five minutes. Check `dueRecurring` for a backlog of active templates due through today in Prague. A tick logs a warning if `oldestDueMailSeconds` reaches 600, any `exhaustedJobs` remain or `queueCheckFailed` is true. The mail age starts at the scheduled attempt time, excluding future retries.

`Invoice delivery problem` logs count transitions to `failed` or `unknown`. Check with the recipient before resending an uncertain delivery. Set up alert routing in your log service.

Set `CINKBOT_LOG_OPERATIONS=1` to emit a JSON `Operation` event for each call to the business operation registry. Group by `operation`, `surface` and `outcome` to count failures, including MCP errors inside HTTP 200 responses. `durationMs` covers validation, external preparation and the database call. Errors before dispatch, such as a rejected bearer token, are outside this metric. Logging is off by default. Review log volume before enabling it permanently.

## HTTPS and outgoing mail

The stack binds only the app and Mailpit web ports to host loopback. PostgreSQL, RustFS and Gotenberg have no published ports. The app and worker have outbound network access. The app can reach ARES for company lookups.

Before exposing the app, restrict access to intended users. Registration is open to anyone who can reach the app. Put an HTTPS reverse proxy on the host in front of `127.0.0.1:5180`. Keep Mailpit private. Forward the original Host and allow requests of at least 6 MiB. Set `CINKBOT_ORIGIN` to the exact external origin including scheme and any non-default port, without a path or trailing slash. This sets both the app and Better Auth origins.

For example, use the following settings if your proxy **overwrites** the client IP header on every request.

```dotenv
CINKBOT_ORIGIN=https://invoices.example.org
CINKBOT_ADDRESS_HEADER=X-Real-IP
```

Leave the header empty for direct access. With `X-Forwarded-For`, set `CINKBOT_XFF_DEPTH` to the number of trusted hops. The app uses this address for rate limits.

To enable real delivery, first stop the stack with the original capture configuration. Edit the existing mail section in `.env.standalone` and run `./deploy/cinkbot up`. Use a sender authorized by your provider.

```dotenv
COMPOSE_PROFILES=
CINKBOT_MAIL_CAPTURE=false
CINKBOT_FROM=invoices@example.org
CINKBOT_NOTIFICATION_FROM=notifications@example.org
CINKBOT_NOTIFICATION_REPLY_TO=info@example.org
CINKBOT_SMTP_HOST=smtp.example.org
CINKBOT_SMTP_PORT=587
CINKBOT_SMTP_USER=invoices@example.org
CINKBOT_SMTP_PASSWORD='replace-with-provider-secret'
```

The app and worker use one SMTP login. Each address setting accepts one email address without a display name.

- `CINKBOT_FROM` sends invoices and reminders. Replies go to the supplier specified on the reviewed message.
- `CINKBOT_NOTIFICATION_FROM` sends verification and reset codes, invitations and morning summaries. Leave it empty to use `CINKBOT_FROM` for all mail.
- `CINKBOT_NOTIFICATION_REPLY_TO` directs replies to notifications to a monitored inbox. Leave it empty if the notification sender already receives replies.

Compose passes `CINKBOT_ORIGIN` to both services as `BETTER_AUTH_URL`. The worker needs this URL to link to **Upozornění** in opt-in morning summaries. The scheduler checks every ten minutes in the 07:00 hour in Prague. A stopped worker skips that morning and can include still-unread alerts on the next run. The app sends codes and invitations directly, so registration and account recovery depend on working mail delivery even if invoice sending is unused. Test verification and password recovery after changing SMTP providers. Keep Mailpit inaccessible to other users because it receives sign-in codes.

Both processes use STARTTLS on port 587 and implicit TLS on 465. With `SMTP_LOCAL_CAPTURE=true`, the only allowed targets are `mailpit:1025` on Compose and `mailpit.railway.internal:1025` on Railway, both without SMTP credentials. Keep that port private. Anyone with access to the inbox can read verification codes and password resets for all accounts. Restrict its UI and API to the test team and switch to a real relay before onboarding customers.

After `up`, run `./deploy/cinkbot mail-check`. It checks all configured sender and reply address formats and [verifies SMTP](https://nodemailer.com/smtp#verifying-the-configuration) from each running container, including TLS and login when configured. It reports `Mailpit capture` or `delivery` for each service, sends no mail and exits with an error if either check fails. A successful connection leaves sender authorization and inbox delivery untested.

Before switching from capture to delivery or changing senders, run `node packages/core/scripts/mail-check.mjs --require-empty-queue` inside the worker container. It reports counts of pending deliveries, active mail jobs and digest subscriptions. It exits with an error if deliveries or jobs are pending. Review any digest subscriptions separately to avoid sending test summaries to real recipients.

Before enabling delivery, authorize each sender and follow your provider’s instructions for SPF, DKIM and DMARC on each sending domain. [Google’s sender guidelines](https://support.google.com/mail/answer/81126?hl=en) recommend all three. Test each sender with a mailbox you control. Check authentication and the address offered when replying.

## Remote MCP

To enable [MCP registration](architecture.md#connecting-mcp-clients) on an HTTPS installation, set `CINKBOT_MCP_REGISTRATION=1` in the standalone environment file and recreate the app. This option is off by default for remote origins.

## Registration protection

For optional [Turnstile protection](development.md#registration-protection), create a Managed widget for the hostname in `CINKBOT_ORIGIN`. Set `CINKBOT_TURNSTILE_SITE_KEY` and `CINKBOT_TURNSTILE_SECRET_KEY` together in the private Compose environment file and run `./deploy/cinkbot up`. Leave both empty to disable it.

When enabled, registration requires JavaScript. Allow scripts and frames from `https://challenges.cloudflare.com` if your proxy sets a Content Security Policy. The app also needs outbound HTTPS access to this host for verification. Check direct and invited registration in a fresh browser session after enabling it. An unavailable verification service blocks new accounts without interrupting existing users' sign-in.

## Record a returned message

Monitor your SMTP provider's delivery reports for the configured envelope sender. The supplier receives replies via Reply-To. Cinkbot does not read a mailbox or subscribe to any provider automatically.

For a **confirmed permanent failure** of a previously accepted invoice email or reminder, find the original outbound Message-ID in the provider's report. Verify the recipient and failure with the provider. Use the complete original value, including angle brackets, in place of this example.

```sh
printf '%s\n' '<00000000-0000-4000-8000-000000000000@example.org>' | ./deploy/cinkbot mail-bounce
```

Only a trusted operator should run this command. Anyone with the message can see its ID. Never connect unverified inbound email directly to this command. It matches the delivery ID and original sender domain and preserves the original SMTP handoff time. Running it again leaves the first report time unchanged. It never sends mail. Temporary delays, account messages and ambiguous SMTP outcomes are outside its scope.

The list flags the problem and the detail shows **Nedoručeno** in the message history. Check the recipient, fix the address in the contact for future invoices and enter the corrected address when sending the existing invoice again. Postal addresses and email on the issued document are snapshots. A successful resend leaves the earlier failure visible in history.

## Back up a running installation

```sh
snapshot=$(./deploy/cinkbot backup /srv/backups/cinkbot)
./deploy/cinkbot verify "$snapshot"
```

The helper prints the completed directory path. Without a parent directory it uses `.local/backups` inside the checkout. The backup contains personal and business data in **unencrypted** form. Restrict access, encrypt backups before copying them off the host, and monitor disk usage and job failures. Keep the release identifier and private configuration separately with your recovery materials.

| File            | Contents                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `database.dump` | PostgreSQL custom-format dump including accounts, invoices, changes, payments, mail history, jobs and migration state |
| `logos.ndjson`  | Immutable PNG objects, one encoded object per line, including historical logos and stamps                             |
| `auth.sha256`   | Fingerprint used to check the original authentication secret                                                          |
| `manifest`      | Backup format version and SHA-256 checksums                                                                           |

The database snapshot comes first. The app stores each image before saving a reference and never overwrites it. Objects uploaded during the dump can therefore add unused files to a backup. Keep old objects in the bucket. The exporter checks object contents and fails if a referenced image is missing. Generated PDFs are rendered from invoice revisions on demand. The backup excludes credentials from the environment file, the image and Mailpit messages.

A successful run renames its private staging directory to a timestamped directory. Ignore `.partial.*` directories when copying backups. Inspect failures before removing abandoned staging files. Checksums detect corruption. Only restore trusted backups and regularly test a full recovery.

### Schedule

For a daily run at 02:15 host time, install a cron entry under the deployment account. Adjust the checkout and backup paths, set a PATH that includes Docker and OpenSSL, and arrange alerts for failures. The helper does not install a schedule or delete old snapshots. Apply your retention policy in the backup destination.

```cron
15 2 * * * cd /srv/cinkbot && ./deploy/cinkbot backup /srv/backups/cinkbot
```

### Restore to a new project

1. Recover the same release and the original `.env.standalone` with private file permissions. Keep the original `CINKBOT_AUTH_SECRET`. Use a separate config file with local capture enabled for drills. For a live cutover, pause writes and stop the old stack before reusing its ports.
2. Select an unused project name. Restore refuses existing containers and either existing volume. Use a new directory path in the commands below for your actual snapshot.

```sh
export CINKBOT_PROJECT=cinkbot-recovered
snapshot=/srv/backups/cinkbot/REPLACE_WITH_SNAPSHOT
./deploy/cinkbot verify "$snapshot"
./deploy/cinkbot build
./deploy/cinkbot restore "$snapshot"
./deploy/cinkbot ps
```

3. Restore checks the secret, starts only the database and storage, imports PostgreSQL in one transaction, restores images and reads back every referenced logo and stamp. It marks queued and in-flight deliveries as `unknown` because SMTP may have accepted them after the snapshot. Check with recipients before sending again. It also flags active recurring templates due on or before the restore date as **Ke kontrole**. The original installation may already have issued those invoices since the backup. The app and worker stay stopped until you review the configuration.
4. Run `./deploy/cinkbot up`. Sign in, open a historical invoice, download its PDF and check its logo and stamp. Validate payments, documents and email history before routing traffic. In **Faktury → Pravidelné faktury**, check for invoices issued after the snapshot and reconcile the number series. Edit each flagged template to select its next unissued date before reactivating it. Keep using the recovered project name for subsequent commands and backups.

The helper serializes changes within one checkout using `.local/PROJECT.lock`. If interrupted, check that no command is still running before clearing a stale lock. A failed import also leaves `.local/PROJECT.restore-pending` to block startup. Inspect the error, stop the failed project and retry with a fresh project name. Preserve the previous installation until recovery is verified.

## Upgrade and rehearse recovery

When crossing migration `0031`, pause writes and stop the old worker with `./deploy/cinkbot stop worker` before backing up. Leave pending invoice mail for the upgraded worker. The old worker does not check for a subsequent credit or cancellation. The new one cancels older queued messages on credited invoices so the sender can review the wording again.

For other upgrades, pause writes and allow pending deliveries to finish. In either case, back up and verify the running installation. Stop it, switch to the new release, build the image and run `up`. For rollback, use the previous release and restore its backup to a fresh project. Keep the PostgreSQL major version pinned across ordinary upgrades.

For a repeatable local recovery drill, install the development dependencies and Playwright Chromium, build the default standalone image, free ports 15180 and 15181 and run the [integration test](../apps/app/scripts/test-standalone.mjs).

```sh
node apps/app/scripts/test-standalone.mjs
```

It creates temporary projects with test credentials and Mailpit, uploads a logo and stamp, backs up an invoice with a queued email, checks restore safeguards, restores into fresh volumes and verifies a new invoice, PDF email, full payment and CSV export. It removes its own containers and volumes afterwards.
