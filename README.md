# Cinkbot

Cinkbot is an open source invoicing app for Czech freelancers and small businesses, built by [GTDN](https://www.gtdn.online/). Issue an invoice from your phone, send a PDF and track payments.

[Use Cinkbot for free](https://cinkbot.cz/) · [Self-host with Docker Compose](docs/self-hosting.md) · [MIT License](LICENSE) · [Brand rules](BRAND.md)

The [SvelteKit app](apps/app) supports sign-in, multiple invoicing profiles, supplier settings, team access, customers, a price list and CZK invoices. The app, REST, MCP and WebMCP share [directory](docs/architecture.md#directory-interfaces) and [invoice operations](docs/architecture.md#invoice-interfaces). The [Astro website](apps/web) and app share [design assets](packages/ui).

[Product vision](docs/vision.md) · [Planned features](docs/features.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [Brand guide](docs/brand/README.md)

![Cinkbot wordmark, bell symbol and mobile interface concept](docs/brand/Cinkbot-identita-02.png)

## Self-host with Docker Compose

Run `./deploy/cinkbot init`, `./deploy/cinkbot build` and `./deploy/cinkbot up` from the repository root. Open [the app](http://127.0.0.1:5180). Mail stays in [local capture](http://127.0.0.1:5181) by default. See [the installation and recovery guide](docs/self-hosting.md) for HTTPS, SMTP, updates, scheduled backups and restore testing.

## Install

Use Node.js 24, Corepack and pnpm. The repository pins Node.js in [`.nvmrc`](.nvmrc) and pnpm in [`package.json`](package.json). With nvm installed, run these commands from the repository root.

```sh
nvm install
corepack enable
pnpm install --frozen-lockfile
```

## Run the app

Start Docker with Compose support, then run these commands from the repository root.

```sh
pnpm setup:app
pnpm dev:app
```

Open [127.0.0.1:5174](http://127.0.0.1:5174), register and enter the six-digit verification code from [Mailpit](http://127.0.0.1:58025). Confirm your name to invoice as a sole trader, or enter your company name. Complete the billing details and optionally add a bank account for transfers. You can defer setup and resume from **Přehled**. Use the profile switcher to add another supplier. Owners can edit each profile independently in Settings. Only an explicit lookup sends the business registration number to ARES. Each profile gets a URL based on its name. Open **Upravit fakturační profil** in the profile switcher or choose **Nastavení → Fakturační profil**. Owners can change the address, upload an icon and choose a profile color. The color previews immediately and applies to the whole team after saving. Each profile keeps its color in the switcher, including a colored outline for custom icons. The default is **Švestka**. The bell, active navigation, controls and charts use separate shades for light and dark modes. Profiles, tags and invoices share 13 presets. Each selection is saved separately. **Mono** is black in light mode, white in dark mode and always black on paper. Tags can also use a custom hex color. Previous links still work and invoice logos and colors stay unchanged.

Run `pnpm setup:app` again when upgrading an existing checkout. It creates a local `.env` if missing, adds missing local storage and mail configuration and applies the app and Graphile Worker migrations. Existing SMTP settings are preserved. PostgreSQL, Gotenberg and RustFS listen on loopback ports 54329, 3017 and 59001 respectively. Keep the generated credentials with the local database and asset volume. Use `docker compose stop` to stop the services without deleting data.

The first sign-in with an unverified email also requires a code. To recover a password, choose **Zapomněli jste heslo?**, enter your email, then use the recovery code to set a new password. Codes expire in ten minutes. Use the most recent code in the browser that requested it.

To install Cinkbot, open the sign-in page or a billing profile over HTTPS (or on local loopback) and choose the browser’s install or **Add to Home Screen** command. The [manifest](apps/app/static/manifest.webmanifest) launches **Přehled** in a standalone window. The server checks your session and selects your current billing profile at launch.

The app requires a connection. After the first online visit, the [service worker](apps/app/src/service-worker/index.ts) can show **Jste offline**. If a page fails to load while the browser still reports a connection, **Zkusit znovu** also lets you reopen the same page without resubmitting a form. The worker does not cache billing data, intercept downloads or queue submissions. The public Astro site is separate.

To try invitations, open **Nastavení → Tým a přístupy → Pozvat uživatele**, choose a role and send an invitation. Open the link from Mailpit in another browser profile and sign in or register with the invited address. The link expires after 48 hours. If delivery fails, the owner can still copy the link on the confirmation screen.

Open **Kontakty** to enter a customer or **Ceník** to save an item in CZK. Use Ctrl+K or ⌘K to start an action, jump to a settings section or find an invoice, customer or item. Owners and clerks can edit the directory. Accountants can read and export it. The export menu includes all matching pages of the selected list and omits customer notes.

Select a name in **Kontakty** to see that contact’s invoices, annual totals and payment history. Choose **Nová faktura** to start with the contact selected. Use **Upravit** on the detail page or in the row menu to edit in a side panel. Price list items open directly in a side panel.

Open **Faktury → Nová faktura**. Choose a customer or add one in the side panel. Saving the customer writes to the directory immediately. Use **Banka a platby** to manage saved accounts and **Další možnosti** to select a different account on one invoice. **Uložit koncept** (Ctrl+S or ⌘S) saves even an incomplete draft. **Náhled** renders the current form as a watermarked PDF without saving. **Vystavit fakturu** assigns a permanent number. You can download the PDF or duplicate the invoice from its detail page.

Choose **Upravit** on an issued invoice to open the same editor. **Uložit změny** saves a new revision with the original number and variable symbol. **Historie změn** shows who changed what and when, with PDFs of the issued versions. Saving a revision does not notify the customer. The editor previews any remaining balance or overpayment after a change.

For a return or subsequent discount, open the original invoice and choose **Vystavit dobropis** (VAT payer) or **Stornovat** (non-payer). Enter the reason and dates. Keep the proposed amounts to cancel the remaining balance or reduce them for a partial credit. For multiple lines, choose **Upravit částky** to see the breakdown. Each [credit](docs/architecture.md#credit-notes-and-cancellations) gets its own number. The linked documents can no longer be edited. You can still issue another credit for the remainder. No email or money is sent.

Choose **Zapsat úhradu** from an issued invoice’s menu or its **Úhrady** section. The amount defaults to the outstanding balance. Enter a smaller amount to record a partial payment. Check the date and method, optionally add an internal note and choose **Uložit úhradu**. Use **Zrušit úhradu** on a mistaken entry to reverse it while keeping its history. These actions only update the payment records in Cinkbot. See [payments](docs/architecture.md#payments) for access and retry rules.

For [local Air Bank delivery](docs/bank-notices.md), set `CINKBOT_BANK_MAIL_DOMAIN=aviza.example.test` in the root `.env`, run `pnpm db:migrate` against local PostgreSQL and restart the app. Run `pnpm dev:bank-mail` separately. As the profile owner, add a CZK account ending in `/3030` and open **Nastavení → Banka a platby → Připojit Air Bank**. The private SMTP receiver on `127.0.0.1:2526` verifies original messages before saving receipts. The test domain has no public mail routing. Leave your bank settings unchanged.

To try [simulated matching](docs/architecture.md#test-transactions), use a disposable local profile and add `CINKBOT_TEST_TRANSACTIONS=1` to the root `.env` before starting the app. As the owner, open **Nastavení → Banka a platby → Historie plateb → Přidat testovací platbu**. Choose **Předvyplnit z faktury** to copy the variable symbol, account and balance. Decrease the amount to try review, or keep it unchanged for an exact match. **Matched test payments change the invoice balance in this database.** No bank connection or email is involved. Remove the flag and restart to hide the simulator. Existing payments remain in the invoice history.

For a read-only check, choose **Náhled avíza** on the same page. Try an Air Bank payment, a Fio payment or a daily balance using the built-in examples. The [format guide](docs/bank-notices.md) lists which Czech messages can be compared with invoices. This preview has no live inbox and cannot post a payment.

Open **Přehled** to see outstanding and overdue balances across all years. After your first invoice, compare invoiced amounts and recorded payments by month, quarter or year. Expand the table below the chart for exact amounts. Select an unpaid invoice under **Splatnosti** to review it or use **Zapsat úhradu** to record a payment. **Přeplatky k vrácení** shows any overpayments. After returning the money, choose **Zapsat vratku** on the dashboard or on the original invoice.

Open **Faktury → Exportovat** and choose a period by issue date or tax date (DUZP). Check the invoice count and gross total. **Podklady pro účetní** downloads a ZIP with a CSV overview, PDFs and standalone ISDOC files. Cinkbot generates the files on demand. A credit belongs to the period of its own date. See [accounting exports](docs/accounting-exports.md) for the formats, limits and import checks.

Open **Faktury → Pravidelné faktury** to create a recurring invoice. Enable **Odesílat PDF e-mailem** and check the recipient and Prague time to issue and send the PDF automatically. If today's time has passed, saving an active template can issue and queue the first email immediately. A paused schedule skips missed dates when resumed. Deleting the template keeps issued invoices. Existing issue-only templates continue without email until you enable it.

Open **Osobní účet** from the avatar menu or **Nastavení** to edit your name, upload or remove a personal photo and change your password across all businesses. Only the signed-in account holder can fetch their personal photo. Changing the password signs out other sessions.

For both personal and business avatars, the browser crops and resizes JPG, PNG and WebP files up to 20 MB and 50 megapixels before upload. Without JavaScript, choose a file up to 2 MB and 16 megapixels. The server validates the upload and keeps only the latest 192 × 192 WebP thumbnail in PostgreSQL.

Under **Nastavení**, use **Fakturační profil** for the supplier, address, VAT and contact details, including **E-mail na faktuře** for replies. In **Fakturace a číslování**, use **Navázat na poslední fakturu** to suggest the next number from the current year's series. Check the preview and save. This page also sets the due period, payment method, unit, introductory text and separate invoice and reminder templates. Use `{číslo}`, `{částka}` and `{splatnost}` in either the subject or the message. An invoice uses its full amount and a reminder uses the outstanding balance.

In **Tým a přístupy**, check the profile and permissions before inviting a colleague. Owners and accountants can choose **Zamknout doklad** on an issued invoice. The history records each lock and unlock. Payments and internal notes remain available. Everyone on the team can see **Interní poznámky** and edit their own entries. These notes stay out of PDFs, emails and exports.

Saving a supplier or customer leaves issued invoices intact. Choose **Hromadná oprava faktur** on the billing profile or **Aktualizovat faktury** on the contact to copy filled-in details. Set the first issue date, review the differences and confirm up to 50 documents per page. **Další možnosti** lets you select individual fields. Each correction creates a new revision without sending email.

In **Daně a účetnictví**, the owner can record the accounting method and optional flat-tax band and select the team's initial export format. Cinkbot does not calculate tax or insurance contributions from these preferences. In the export dialog, choose **Období → Minulý měsíc** and check the filters and changes since the last complete file export.

Use the bell to open **Upozornění**. Review outstanding invoices after reminders, delivery problems and blocked schedules. Unmatched test payments appear only for owners. Each member can choose which alerts to include under **Ranní souhrn**. Email summaries are off by default.

Choose **Odeslat e-mailem** on an issued invoice or in its list menu. Review the recipient, subject, message and PDF, then select **Odeslat e-mail**. Choose **Použít adresu z kontaktu** when the saved contact has a newer email address. Changing the recipient here leaves the directory untouched. The invoice detail shows the email history and flags edits made after sending.

For an overdue invoice, choose **Poslat upomínku** from the list or invoice detail. Check that the payment has not already arrived. Review the remaining balance, recipient and message before sending. The list shows the number of reminders sent and the latest date. The **E-maily** section keeps the reviewed text and status of each attempt.

`pnpm dev:app` starts the app and the worker for [recurring invoices](docs/architecture.md#recurring-invoices) and mail. The generated development settings point to [Mailpit](http://127.0.0.1:58025) on loopback SMTP port 51025. Mailpit captures messages locally without forwarding them. If you have configured a different SMTP server, check the target before testing.

Open **Nastavení → Vzhled faktur** as the profile owner to choose a template, color and QR payment setting. **Klasická** groups dates and payment details under the parties. **Úsporná** uses a dense table and a separate payment strip. **Výrazná** highlights the amount in the header. The new palette highlights a single rule and the amount due. Existing documents keep their saved colors and template, including the original classic version. One image holds the logo. A second optional image holds the stamp, signature or both. Each file can be a PNG, JPEG, WebP or self-contained SVG up to 2 MiB. **Náhled PDF** uses example items and your saved supplier details without saving changes. **Uložit změny** sets defaults for new invoices. Changing or removing either image preserves it on saved drafts and issued invoices. Use **Další možnosti** in the editor to show or hide the stamp and override the template, color and QR setting on a single invoice. If the profile stamp has changed, choose **Převzít z nastavení** to apply it to that document. Eligible issued bank transfers include a scannable payment code when enabled. Drafts and examples use a placeholder.

## Run the built app and worker

To run a built app, set `DATABASE_URL`, `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET` in the process environment. Set `ORIGIN` to the same origin as `BETTER_AUTH_URL`. Set `GOTENBERG_URL` to the internal renderer URL if it differs from `http://127.0.0.1:3017`. Run `pnpm --filter @cinkbot/app build` and `pnpm --filter @cinkbot/app start` with the workspace sources and dependencies available. The [server entry point](apps/app/scripts/server.mjs) handles native OAuth clients alongside SvelteKit. It listens on `127.0.0.1:3000` unless `HOST` and `PORT` override the defaults.

By default the app uses the socket address for rate limits. If a trusted reverse proxy overwrites the client address header on every request, set `ADDRESS_HEADER` to that header. For `X-Forwarded-For`, set `XFF_DEPTH` to the number of trusted hops. The same settings apply to browser and native OAuth requests.

For logo and stamp uploads and branded PDFs, provision a private S3-compatible bucket with conditional writes and set `S3_ENDPOINT` (HTTPS), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Grant read and write access under `logos/`. Loopback development storage and the private Compose service support `S3_AUTO_CREATE_BUCKET=true`. Keep the request limit at least 6 MiB at the server and proxy to accommodate base64 uploads. Back up the bucket with PostgreSQL. It contains normalized logos and stamps, never generated PDFs.

Run `pnpm db:migrate` before starting either process. Build the [worker](apps/worker) with `pnpm --filter @cinkbot/worker build` and run `pnpm --filter @cinkbot/worker start` alongside the app. Give both processes the same database, Gotenberg, image storage, `BETTER_AUTH_URL` and mail settings.

| Variable                     | Purpose                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `INVOICE_MAIL_FROM`          | Required sender for invoices and reminders. Replies go to the supplier's address reviewed when sending.                |
| `NOTIFICATION_MAIL_FROM`     | Sender for verification and password reset codes, invitations and morning summaries. Defaults to `INVOICE_MAIL_FROM`.  |
| `NOTIFICATION_MAIL_REPLY_TO` | Optional contact address for replies to notifications. Leave empty to let recipients reply to the notification sender. |

Use one bare email address per setting. Authorize both senders with the same SMTP provider. For email delivery both processes need `SMTP_HOST`, `SMTP_PORT` (default 587) and, when required, `SMTP_USER` and `SMTP_PASSWORD`. Port 465 uses implicit TLS. Other remote relays require STARTTLS. The standalone stack explicitly opts into plaintext capture on its private Mailpit service.

The worker attaches one PDF to each invoice email. Reminders use plain text without attachments. SMTP acceptance is recorded as **Odesláno**. This confirms handoff to the mail server. Operators can [record a verified permanent bounce](docs/self-hosting.md#record-a-returned-message) so the app marks it **Nedoručeno** without resending the message. See [email operations](docs/architecture.md#invoice-email) for permissions, retries and limits.

### Remote MCP

Set `CINKBOT_MCP_REGISTRATION=1` on the HTTPS app to accept [MCP client registration](docs/architecture.md#connecting-mcp-clients). Each connection needs the user's consent for one billing profile. The worker does not need this setting.

### Registration protection

To enable [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) on both direct and invited registrations, create a **Managed** widget for the app hostname (e.g. `app.cinkbot.cz`). Set `PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` together at runtime on the SvelteKit app and restart it. Only the site key reaches the browser. The worker and marketing website need neither key. See [Compose settings](docs/self-hosting.md#registration-protection) for standalone installations.

The [server check](apps/app/src/lib/server/turnstile.ts) requires a valid single-use token with action `register` and the hostname from `BETTER_AUTH_URL` before account creation or email delivery. Keep both keys unset for local development without Cloudflare. Configuring only one key blocks registration. Sign-in and email verification remain available. Run `pnpm test:browser` to exercise the protected flow using a simulated widget and Siteverify endpoint with a real local Mailpit inbox.

## Run the website

Run `pnpm dev:web` and open [localhost:4321](http://localhost:4321). The Astro website, [Starlight help center](http://localhost:4321/docs) and [brand kit](http://localhost:4321/znacka) need no credentials or database.

Edit the Czech guides in [apps/web/src/content/docs/docs](apps/web/src/content/docs/docs) and add new pages to [the navigation](apps/web/src/data/guides.js). Each guide has an HTML page and a Markdown version that readers can open or copy. Run `pnpm build:web` followed by `pnpm preview:web` to try Pagefind search and the generated exports.

Start with [the agent overview](https://cinkbot.cz/context.md), [the index](https://cinkbot.cz/llms.txt) or [the complete guide collection](https://cinkbot.cz/llms-full.txt). Static hosts serve explicit paths such as `/index.md`, `/docs/index.md` and `/docs/prvni-faktura.md`. On Vercel, clients can also request a page with `Accept: text/markdown`.

Registration, sign-in and the MCP examples point to [the local app](http://127.0.0.1:5174) during development and [app.cinkbot.cz](https://app.cinkbot.cz) in a static build. Set `PUBLIC_APP_URL` to the desired app origin before running the dev server or building for another environment. The links do not configure email delivery.

Set `PUBLIC_REPOSITORY_URL=https://github.com/GTDN-Development/cinkbot.cz` before building to show the GitHub, license and self-hosting links. Omit it to hide the repository links. The invoice screenshots use synthetic data. When hosting your own instance, update the privacy and cookie notices to match your service.

The [branding build](apps/web/scripts/social-images.mjs) generates 1200 × 630 PNG link previews for the homepage and the brand page. Both images ship in the brand kit. Run `pnpm build:web` and `pnpm --filter @cinkbot/web test:seo` to check the static output.

Production `/robots.txt` points crawlers to the [sitemap](https://cinkbot.cz/sitemap-index.xml) for the website and guides. The brand kit and billing app stay out of search. Set `VERCEL_ENV=preview` when building a preview outside Vercel to disable indexing.

## Workspace commands

| Command             | Purpose                                                                |
| ------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`          | Start all workspace development servers                                |
| `pnpm check`        | Check formatting and types, then build the workspace                   |
| `pnpm db:generate`  | Generate a Drizzle migration after a schema change                     |
| `pnpm db:migrate`   | Apply pending migrations to the configured PostgreSQL database         |
| `pnpm test`         | Run Vitest against a disposable PostgreSQL container                   |
| `pnpm test:browser` | Run Playwright with isolated PostgreSQL, Gotenberg, RustFS and Mailpit |
| `pnpm format`       | Format source files with Prettier                                      |
| `pnpm build`        | Build all projects, including the website in `apps/web/dist`           |
| `pnpm preview:web`  | Preview the built website locally                                      |

To run a subset of browser tests, append a file name or filter such as `pnpm test:browser mcp-clients.spec.ts`. Both test suites require Docker. Install Chromium once with `pnpm --filter @cinkbot/app exec playwright install chromium`. For additional browser coverage, install the WebKit and Firefox engines with `pnpm --filter @cinkbot/app exec playwright install webkit firefox`. Run `pnpm test:browser --browser=webkit` and `pnpm test:browser --browser=firefox` separately. For deterministic request interception in WebKit, block service workers in specs that simulate failures with `page.route`. The PWA suite exercises the real worker by stopping and restarting its own local server.

[Release verification](docs/releases.md) covers the required GitHub check, worker readiness and upgrades from an older database. Independent checkouts can run browser tests on different loopback ports by setting `CINKBOT_TEST_PORT` (default 5184). Each checkout needs its own build output.

Use English for code and project documentation. The website, app and invoice copy are in Czech.

## License and brand

The original code and documentation are available under the [MIT License](LICENSE). You can run, modify and distribute Cinkbot commercially. Include the copyright and license notice in copies or substantial portions of the software.

The [brand rules](BRAND.md) apply separately to the names, logos and artwork. You can keep them for your own installation. Use a distinct identity if you offer your own service. Third-party components retain their licenses.

## Interface and assets

The app uses the [shadcn-svelte Vega registry](https://github.com/huntabyte/shadcn-svelte/tree/7da90a37/docs/static/registry/styles/vega) in [packages/ui](packages/ui/src) under the [upstream MIT license](packages/ui/LICENSE.shadcn-svelte). The sign-in and sign-up forms follow the `login-02` and `signup-02` examples. The [Astro button](apps/web/src/components/ui/Button.astro) and Svelte button use the same [Vega variants](packages/ui/src/button/variants.ts) and [theme](packages/ui/src/styles/theme.css). The website renders semantic HTML without loading Svelte.

When updating a Vega component, compare that family against the pinned registry and preserve local behavior.

- [InputOTP](packages/ui/src/input-otp/input-otp.svelte) keeps a native field for users who start typing before hydration. It also handles spaced codes and input methods that omit key events.
- [Calendar](packages/ui/src/calendar/calendar.svelte) and the close buttons in dialogs and sheets use Czech accessible names. [Tabs](packages/ui/src/tabs/tabs-trigger.svelte) use the profile's contrast-tested text color.
- The [selection bar](packages/ui/src/action-bar/action-bar.svelte) uses the Bits UI toolbar for keyboard navigation and lets open menus handle Escape first.

The [brand guide](docs/brand/README.md#rights) covers rights to the Cinkbot and GTDN artwork. Instrument Sans ships under the [SIL Open Font License 1.1](packages/ui/src/fonts/OFL.txt).
