# Developing Cinkbot

Use English for code and project documentation. Write the website, app and invoice copy in Czech. For a standalone installation, follow the [Docker Compose guide](self-hosting.md).

See the [workspace map](architecture.md#workspace-and-deployment) for the SvelteKit app, worker, Astro site and shared packages. The [product vision](vision.md), [feature plans](features.md) and [roadmap](roadmap.md) describe the direction of the project.

## Local development

Use Node.js 24, Corepack and Docker Compose. With nvm, run `nvm install` in the repository root to select the [pinned Node version](../.nvmrc). Corepack reads the pnpm version from [package.json](../package.json).

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm setup:app
pnpm dev:app
```

[Register locally](http://127.0.0.1:5174/registrace), enter the six-digit code from [Mailpit](http://127.0.0.1:58025) in the same browser and choose a name for your test profile. For the [website alone](#website-and-help), stop after installing dependencies and run `pnpm dev:web`.

- `pnpm setup:app` creates a local `.env` if missing, starts the [development services](../compose.yaml) and migrates PostgreSQL and Graphile Worker. Run it again after pulling changes. Keep the generated credentials with the database and storage volumes.
- `pnpm dev:app` starts the [app](http://127.0.0.1:5174) and the worker for recurring invoices and email.
- Stop the development servers with Ctrl+C. Run `docker compose stop` to stop the services and keep their data.

PostgreSQL listens on loopback port 54329, Gotenberg on 3017, RustFS on 59001 and Mailpit SMTP on 51025. **Check the SMTP destination before testing.** Setup preserves any existing mail configuration.

Use a disposable local profile for [bank notices and simulated payments](bank-notices.md). Set `CINKBOT_TEST_TRANSACTIONS=1` in the root `.env` and restart the app. As the profile owner, open **Nastavení → Banka a platby → Historie plateb → Přidat testovací platbu**. Matching a simulated transfer changes the invoice balance. The [browser preview](bank-notices.md#browser-preview) only parses a message.

## Website and help

After installing dependencies, run `pnpm dev:web` and open [the website](http://localhost:4321), [help](http://localhost:4321/docs) or the [brand kit](http://localhost:4321/znacka). If port 4321 is busy, use the URL printed by Astro. The site runs without a database or credentials.

Edit the [Czech guides](../apps/web/src/content/docs/docs) and register new pages in the [navigation](../apps/web/src/data/guides.js). The build generates HTML, Markdown, a search index and [link previews](../apps/web/scripts/social-images.mjs). The brand kit includes the 1200 × 630 website images and a 1280 × 640 GitHub preview. To refresh the repository preview, upload `apps/web/dist/znacka/sdileni-github.png` under **Settings → Social preview** on GitHub.

```sh
pnpm build:web
pnpm --filter @cinkbot/web test:seo
pnpm preview:web
```

- `PUBLIC_APP_URL` controls the sign-in, registration and MCP links. It defaults to `http://127.0.0.1:5174` in development and `https://app.cinkbot.cz` in static builds.
- Set `PUBLIC_REPOSITORY_URL=https://github.com/GTDN-Development/cinkbot.cz` to show GitHub, license and self-hosting links. Omit it to hide them.
- Use `VERCEL_ENV=preview` for preview builds outside Vercel to disable indexing. Production crawlers can use the [sitemap](https://cinkbot.cz/sitemap-index.xml). Update the privacy and cookie notices for your own service.

For agents, see the [overview](https://cinkbot.cz/context.md), [index](https://cinkbot.cz/llms.txt) and [full guides](https://cinkbot.cz/llms-full.txt). Static hosts serve paths such as `/index.md` and `/docs/prvni-faktura.md`. On Vercel clients can also request `Accept: text/markdown`.

## Checks and tests

Run `pnpm check` for formatting, types and the workspace build. Use `pnpm db:generate` after schema changes and `pnpm db:migrate` to apply migrations to the configured database. Check the target first.

Both test suites use disposable Docker services. Install Chromium once before the browser suite.

```sh
pnpm test
pnpm --filter @cinkbot/app exec playwright install chromium
pnpm test:browser
```

Run a single file with `pnpm test:browser mcp-clients.spec.ts`. For other engines, install `webkit firefox` with the same Playwright command, then run `pnpm test:browser --browser=webkit` or `pnpm test:browser --browser=firefox`. Separate checkouts can set distinct `CINKBOT_TEST_PORT` values (default 5184). Each needs its own build output.

For deterministic request interception in WebKit, block service workers in tests that simulate failures with `page.route`. The PWA suite exercises the [real service worker](../apps/app/src/service-worker/index.ts) by restarting its local server. The worker keeps billing data out of its cache and never queues submissions.

To check installation, choose **Add to Home Screen** on the sign-in or profile page over HTTPS or loopback. The [manifest](../apps/app/static/manifest.webmanifest) launches **Přehled** for the current profile after a session check. After a successful visit the app can show an offline page. Billing still requires a connection.

See [release verification](releases.md) for CI, worker readiness and upgrades from older databases.

## Run the built app and worker

Keep the workspace sources and dependencies available. Give both processes the same database, Gotenberg, image storage, `BETTER_AUTH_URL` and mail settings.

1. Set `DATABASE_URL`, `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` in the process environment. Match `ORIGIN` to `BETTER_AUTH_URL`. Set `GOTENBERG_URL` if the renderer runs elsewhere than `http://127.0.0.1:3017`.
2. Configure storage and mail as described below. Build with `pnpm --filter @cinkbot/app build` and `pnpm --filter @cinkbot/worker build`.
3. Run `pnpm db:migrate` once before starting either process.
4. Start `pnpm --filter @cinkbot/app start` and `pnpm --filter @cinkbot/worker start` in separate processes.

### Server and storage

The [server entry point](../apps/app/scripts/server.mjs) handles native OAuth clients alongside SvelteKit. It listens on `127.0.0.1:3000` unless `HOST` and `PORT` override the defaults.

By default the app uses the socket address for rate limits. If a trusted reverse proxy overwrites the client address header on every request, set `ADDRESS_HEADER` to that header. For `X-Forwarded-For`, set `XFF_DEPTH` to the number of trusted hops. The same settings apply to browser and native OAuth requests.

For logo and stamp uploads and branded PDFs, provision a private S3-compatible bucket with conditional writes and set `S3_ENDPOINT` (HTTPS), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Grant read and write access under `logos/`. Loopback development storage and the private Compose service support `S3_AUTO_CREATE_BUCKET=true`. Keep the request limit at least 6 MiB at the server and proxy to accommodate base64 uploads. Back up the bucket with PostgreSQL. It contains normalized logos and stamps, never generated PDFs.

### Outgoing mail

| Variable                     | Purpose                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `INVOICE_MAIL_FROM`          | Required sender for invoices and reminders. Replies go to the supplier's address reviewed when sending.                |
| `NOTIFICATION_MAIL_FROM`     | Sender for verification and password reset codes, invitations and morning summaries. Defaults to `INVOICE_MAIL_FROM`.  |
| `NOTIFICATION_MAIL_REPLY_TO` | Optional contact address for replies to notifications. Leave empty to let recipients reply to the notification sender. |

Use one bare email address per setting. Authorize both senders with the same SMTP provider. For email delivery both processes need `SMTP_HOST`, `SMTP_PORT` (default 587) and, when required, `SMTP_USER` and `SMTP_PASSWORD`. Port 465 uses implicit TLS. Other remote relays require STARTTLS. The standalone stack explicitly opts into plaintext capture on its private Mailpit service.

The worker attaches one PDF to each invoice email. Reminders use plain text without attachments. SMTP acceptance is recorded as **Odesláno**. This confirms handoff to the mail server. Operators can [record a verified permanent bounce](self-hosting.md#record-a-returned-message) so the app marks it **Nedoručeno** without resending the message. See [email operations](architecture.md#invoice-email) for permissions, retries and limits.

### Remote MCP

Set `CINKBOT_MCP_REGISTRATION=1` on the HTTPS app to accept [MCP client registration](architecture.md#connecting-mcp-clients). Each connection needs the user's consent for one billing profile. The worker does not need this setting.

### Registration protection

To enable [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) on both direct and invited registrations, create a **Managed** widget for the app hostname (e.g. `app.cinkbot.cz`). Set `PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` together at runtime on the SvelteKit app and restart it. Only the site key reaches the browser. The worker and marketing website need neither key. See [Compose settings](self-hosting.md#registration-protection) for standalone installations.

The [server check](../apps/app/src/lib/server/turnstile.ts) requires a valid single-use token with action `register` and the hostname from `BETTER_AUTH_URL` before account creation or email delivery. Keep both keys unset for local development without Cloudflare. Configuring only one key blocks registration. Sign-in and email verification remain available. Run `pnpm test:browser` to exercise the protected flow using a simulated widget and Siteverify endpoint with a real local Mailpit inbox.

## Interface and assets

The app uses the [shadcn-svelte Vega registry](https://github.com/huntabyte/shadcn-svelte/tree/7da90a37/docs/static/registry/styles/vega) in [packages/ui](../packages/ui/src) under the [upstream MIT license](../packages/ui/LICENSE.shadcn-svelte). The sign-in and sign-up forms follow the `login-02` and `signup-02` examples. The [Astro button](../apps/web/src/components/ui/Button.astro) and Svelte button use the same [Vega variants](../packages/ui/src/button/variants.ts) and [theme](../packages/ui/src/styles/theme.css). The website renders semantic HTML without loading Svelte.

When updating a Vega component, compare that family against the pinned registry and preserve local behavior.

- [InputOTP](../packages/ui/src/input-otp/input-otp.svelte) keeps a native field for users who start typing before hydration. It also handles spaced codes and input methods that omit key events.
- [Calendar](../packages/ui/src/calendar/calendar.svelte) and the close buttons in dialogs and sheets use Czech accessible names. [Tabs](../packages/ui/src/tabs/tabs-trigger.svelte) use the profile's contrast-tested text color.
- The [selection bar](../packages/ui/src/action-bar/action-bar.svelte) uses the Bits UI toolbar for keyboard navigation and lets open menus handle Escape first.

The [brand guide](brand/README.md#rights) covers rights to the Cinkbot and GTDN artwork. Instrument Sans ships under the [SIL Open Font License 1.1](../packages/ui/src/fonts/OFL.txt).
