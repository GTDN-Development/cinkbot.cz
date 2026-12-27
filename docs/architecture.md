# Application architecture

Cinkbot uses a modular monolith. One SvelteKit server handles the app, HTTP API and agent connections. A separate worker runs background jobs using the same TypeScript business logic and PostgreSQL database.

The [app](../apps/app) uses Better Auth for accounts and organization membership. The [profile loader](../apps/app/src/routes/p/%5Bslug%5D/+layout.server.ts) resolves the current profile and role from the signed-in user’s memberships. Login, onboarding and membership changes use SvelteKit form actions. Supplier settings use a [remote query and command](../apps/app/src/lib/supplier.remote.ts). The native form fallback calls the same operations. The [roadmap](roadmap.md) tracks the remaining features.

## Workspace and deployment

Keep one pnpm and Turborepo workspace on Node.js 24 with strict TypeScript. The website and application share design assets and deploy independently. The static website must build without application credentials or a database.

| Workspace            | Responsibility                                                                 |
| -------------------- | ------------------------------------------------------------------------------ |
| `apps/web`           | Static Czech website built with Astro and Tailwind CSS 4                       |
| `apps/app`           | SvelteKit with adapter-node, Svelte 5, authentication and interface adapters   |
| `apps/worker`        | Scheduled invoice issuance, invoice email and interrupted sends                |
| `packages/ui`        | Design tokens, fonts, artwork, responsive layouts and shadcn-svelte components |
| `packages/core`      | Business operations, permissions, invoice calculations and payment matching    |
| `packages/db`        | PostgreSQL schema, migrations and queries using Drizzle ORM and pg             |
| `packages/documents` | Versioned HTML and CSS templates, payment QR codes and Gotenberg rendering     |

The [standalone Compose stack](../compose.standalone.yaml) runs the app, worker, PostgreSQL, Gotenberg and S3-compatible storage. A one-shot migration service prepares the database and bucket before startup. The marketing site is independent. See [installation and recovery](self-hosting.md).

## One operation per business action

Define each business action in `packages/core` first. An operation declares a name, description, required permission, read or write behavior, Zod 4 input and output schemas, and a handler. Keep framework imports and HTTP responses in the adapters.

| Interface | How it calls the operation                                                                     |
| --------- | ---------------------------------------------------------------------------------------------- |
| Web app   | SvelteKit remote functions call the server-side handler directly                               |
| REST API  | Versioned routes under `/api/v1` map requests and errors to HTTP and expose OpenAPI contracts  |
| MCP       | The official TypeScript SDK exposes authorized tools at `/mcp` using Better Auth MCP and OAuth |
| WebMCP    | Supported browsers register tools for the current session and call the server to execute them  |

The [web forms](../apps/app/src/lib/directory.remote.ts) and [interface registry](../apps/app/src/lib/server/tools.ts) call the same [directory operations](../packages/core/src/directory-operations.ts). The [executor](../packages/core/src/operations.ts) checks permissions, validates input and output, and records changes in one transaction. Write events and integration reads identify the caller and operation without storing request bodies. Errors distinguish invalid input, stale versions and uncertain outcomes.

The REST router reads allowed GET parameters and their scalar types from the same cached Zod contract used for OpenAPI. It rejects repeated parameters and attempts to override the record or profile. Core validates the parsed values. Use `x-required-scopes` to check all permissions for an operation. Discovery and execution both require the full set.

The app applies its selected `system`, `light` or `dark` mode before the first paint. The browser stores only the preference, listens for changes in other tabs and follows system changes in automatic mode. The neutral dark tokens are local to the app. Invoice templates and print previews retain their own colors.

## Directory interfaces

In the Czech interface, use **Kontakty** for the directory, navigation and dashboard. On invoices, including the editor, history and PDF, **Odběratel** and **Dodavatel** identify the two parties. **Kontaktní údaje** means email and phone. The API uses `customer` for both a directory record and the customer snapshot on an invoice.

The public contract at `GET /api/v1/openapi.json` describes billing profiles, customers, catalog items, invoices and their related operations. REST derives the profile from the OAuth grant. Remote MCP fills in `organizationId` from the grant when omitted. Clients can still pass the advertised constant. An explicit mismatch fails. WebMCP requires the current tab’s profile ID. All interfaces recheck membership and permissions on each call.

| Action                                                   | REST path under `/api/v1`                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Search active or archived records                        | `GET /customers` or `GET /catalog` with `search`, `archived`, `limit` and `offset` |
| Find an exact IČO in either list without contacting ARES | `GET /customers/by-ico?ico=…`                                                      |
| Look up public billing details                           | `POST /customers/ares` with `ico`                                                  |
| Create a record                                          | `POST /customers` or `POST /catalog`                                               |
| Read, replace or change archive status                   | `GET`, `PUT` or `PATCH` on `/customers/{id}` or `/catalog/{id}`                    |

Use `search_workspace` (`GET /api/v1/search?search=…`) with both `directory:read` and `invoice:read`. Enter at least two characters. Results include invoices, drafts, active contacts and active catalog items. Pagination applies separately per group, with four results per group by default and a maximum of 20. Exact document numbers take priority over references in other documents.

Prices are integer haléře. Search ignores case and diacritics. PostgreSQL sorts active and archived contacts by name using Czech ICU collation (`cs-x-icu`) before pagination. The contact ID breaks ties. Each nonempty IČO belongs to a single customer per profile, including archived records. A replacement needs every editable field and the current `version`. A status change needs `archived` and `version`. On a conflict, read the current record before retrying.

The editor holds the version it opened even when the list refreshes. On a conflict it compares the original, local and latest values. Unrelated edits can be combined. If two people changed the same field differently, the person editing chooses which value to keep. Applying the comparison only updates the form. Saving still checks the version that was reviewed.

REST and the Streamable HTTP MCP endpoint use authorization code flow with PKCE (S256). Request one resource per grant, the absolute URL of `/api/v1` or `/mcp`. Discover the authorization server under `/.well-known/oauth-protected-resource/api/v1` or `/.well-known/oauth-protected-resource/mcp`. Select `directory:read` for customer details including notes and the catalog, `directory:write` for changes and optionally `offline_access` for refresh tokens. Approval binds the connection to one profile and membership. In **Nastavení → Moje propojení**, badges summarize the effective permissions of each grant. Match the last successful operation and short ID when several grants share the same name. **Oprávnění** opens an editor for individual operations. It also shows role restrictions and missing reads for reconciliation. **Jen čtení** and **Import dat** replace the selection. Import enables reading and writing contacts, invoices and payments plus reading the dashboard. It leaves sending and corrections off.

Only a signed-in user can edit their own grant. A version check prevents a stale tab from overwriting newer choices. The grant's nullable enabled scope list defaults to the full original consent. Each discovery and operation checks the intersection of that list, the original consent, the current token and the current role. Changes are audited and apply to existing tokens, including after rotation. Refresh the client's `tools/list` after saving. Granting a previously unapproved scope or changing background access requires a new authorization. Revocation is a separate, confirmed action. A new connection gets its own grant. Revoking it leaves other grants intact.

[WebMCP](../apps/app/src/lib/webmcp.ts) uses the browser session and the profile displayed in the tab. Changing profiles removes the previous tool registrations. The app remains usable when the browser lacks a tool registration API. Temporary discovery failures retry with backoff and preserve existing tools. A rejected registration is isolated to that tool. Expired sessions clear the catalog. Registration retries never replay tool calls.

### Connecting MCP clients

In **Nastavení → Moje propojení**, copy the MCP address into a client that supports Streamable HTTP, OAuth and dynamic client registration (DCR). Choose the billing profile and enable only the needed operations. Directory read access starts selected when requested. Writes, sending, reminders and background access each need explicit consent. Expand **Čtení**, **Zápis**, **Odesílání** or **Přístup na pozadí** to review individual permissions. During initial consent, **Jen čtení** and **Import dat** clear background access. If needed, enable it after choosing the preset. Later edits leave background access unchanged. Without background access, the token expires after 15 minutes. **Zapnout vše** includes only requested permissions available to your role. Changing profiles resets the selection. Connect a second client separately. To check a new connection, list the available tools and read a single page of contacts with `list_customers` if enabled.

- The client uses the protected resource URL ending in `/mcp`, including the exact scheme and host, with no trailing slash. Supply one `resource` parameter per authorization request. Let clients that discover the resource automatically do so.
- On HTTPS installations, set `CINKBOT_MCP_REGISTRATION=1` on the app to advertise and enable DCR. New registrations can request **only MCP**. Hosted REST integrations still need separately provisioned clients. Turning off registration does not revoke existing grants.
- Native clients such as [Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) use public PKCE clients and HTTP loopback callbacks. [ChatGPT](https://developers.openai.com/plugins/build/auth) and [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) each use a single exact HTTPS callback. Other hosted callbacks need a change to the [registration policy](../packages/core/src/mcp-registration.ts) or separate provisioning. Registration alone grants no access to user data.
- [Grok Bot and Cursor](https://docs.grok.com/build/agents-window/mcp) can register desktop and web callbacks together using PKCE without a client secret. The server checks every address against a fixed copy of their [published callbacks](https://cursor.com/oauth/mcp-client.json). In Grok Bot, open the connector and choose **Authenticate**. [Connected apps are shared across bots on the account](https://docs.grok.com/grok-bot/computer-and-apps), so review the permissions before approving.
- [Visual Studio Code](https://github.com/microsoft/vscode/blob/4b2e229d9eecadaab4b4c2825906a0c2a4ae8f68/src/vs/base/common/oauth.ts) registers both vscode.dev redirects and its loopback callbacks in a single native PKCE client. The server checks its callback list independently of other providers. A mixed list from unrelated providers returns `invalid_redirect_uri`.
- Loopback development installations allow local registration for MCP and REST. Hosted callbacks require the same opt-in flag as production.
- Tools share validation and permission checks with the app. Write annotations flag potential data changes or external effects. For validation errors, MCP returns up to five field paths and issue codes without the submitted values. Re-read records after a version conflict before attempting a new change.

## Billing profile

Owners can use `read_billing_profile` (`GET /api/v1/billing-profile`, scope `supplier:read`) and `update_billing_profile` (`PATCH /api/v1/billing-profile`, scopes `supplier:read` and `supplier:write`). Previously connected clients need new consent for these scopes. The same operations are available through WebMCP for an owner in the current profile.

An owner with `supplier:read` can use `lookup_supplier_in_ares` (`POST /api/v1/billing-profile/ares`). Only the eight-digit IČO is sent to ARES. Compare the result with `read_billing_profile` before sending any changes. Both supplier and directory lookups authorize first, release the database locks before network I/O and check permissions again before returning the result.

Send the version returned by the read and a nonempty `changes` object, for example `{"version":4,"changes":{"email":"fakturace@example.test"}}`. Only supplier identity, address, VAT status, contact and registry details are editable. A blank string clears an optional field. The merged result must validate, including the DIČ when required by the VAT status. On conflict, re-read and confirm the intended change. A repeated value leaves the version alone.

The changes affect new invoices and scheduled issuance. Email also determines the reply address. Review recurring templates after a VAT status change. Saved invoices, drafts, bank accounts, numbering, appearance, profile URL and team permissions are independent. Use the reviewed correction operations for existing documents.

## Invoice interfaces

The [editor](../apps/app/src/lib/invoices/Editor.svelte) and [remote functions](../apps/app/src/lib/invoices.remote.ts) use the same [invoice operations](../packages/core/src/invoice-operations.ts) as the API and tools. The invoice permissions are independent of directory access. An application with only directory permissions cannot see drafts or issue invoices.

| Action                                     | REST path under `/api/v1`                                                                                                 | Required scope                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Search by number, party, amount or line    | `GET /invoices` with `customerId`, `recurringId`, `search`, `status`, `tag`, `source`, `externalId`, `limit` and `offset` | `invoice:read`                                                                  |
| Read a contact’s billing summary           | `GET /invoices/customer-billing` with `customerId` and optional `year`                                                    | `invoice:read`                                                                  |
| Export issued invoices for a period        | `POST /invoices/export` with `from` and `to`                                                                              | `invoice:read`                                                                  |
| Preview changes since the last file export | `POST /invoices/export/preview`                                                                                           | `invoice:read`                                                                  |
| Read an invoice and its events             | `GET /invoices/{id}` with optional `version`                                                                              | `invoice:read`                                                                  |
| Lock or unlock a reviewed document         | `PUT /invoices/{id}/lock`                                                                                                 | `invoice:locks:write`                                                           |
| Read internal team notes                   | `GET /invoices/{id}/notes`                                                                                                | `invoice:notes:read`                                                            |
| Add a note or update your own              | `PUT /invoices/{id}/notes`                                                                                                | `invoice:notes:write`                                                           |
| List templates and forecast                | `GET /recurring-invoices` with `search`, `offset` and `limit`                                                             | `invoice:read`                                                                  |
| Read one template                          | `GET /recurring-invoices/{id}`                                                                                            | `invoice:read`                                                                  |
| Preview the next invoice                   | `POST /recurring-invoices/{id}/preview`                                                                                   | `invoice:recurring:write` + `invoice:read` + `invoice:write` + `directory:read` |
| Create or edit a template                  | `PUT /recurring-invoices/{id}`                                                                                            | `invoice:recurring:write`                                                       |
| Pause, resume or delete a template         | `PATCH /recurring-invoices/{id}` with `version` and `action`                                                              | `invoice:recurring:write`                                                       |
| List saved bank accounts                   | `GET /invoices/bank-accounts`                                                                                             | `invoice:write`                                                                 |
| Start with supplier details and dates      | `GET /invoices/prepare`                                                                                                   | `invoice:write`                                                                 |
| Read current billing fields for comparison | `POST /invoices/sources` with `customerId` and `catalogIds`                                                               | `directory:read`                                                                |
| Prepare an unsaved copy                    | `GET /invoices/{id}/copy`                                                                                                 | `invoice:read` + `invoice:write` + `directory:read`                             |
| Preview a new invoice or draft             | `POST /invoices/{id}/preview`                                                                                             | `invoice:write`                                                                 |
| Save a draft                               | `PUT /invoices/{id}`                                                                                                      | `invoice:write`                                                                 |
| Delete a draft                             | `DELETE /invoices/{id}` with `version`                                                                                    | `invoice:write`                                                                 |
| Issue a new or existing invoice            | `POST /invoices/{id}/issue`                                                                                               | `invoice:write`                                                                 |
| Validate a historical import               | `POST /invoices/{id}/import/preview`                                                                                      | `invoice:read` + `invoice:write`                                                |
| Import a historical invoice                | `POST /invoices/{id}/import`                                                                                              | `invoice:write`                                                                 |
| Preview number and VS repairs              | `POST /invoices/renumber/preview`                                                                                         | `invoice:read`                                                                  |
| Apply number and VS repairs                | `POST /invoices/renumber/apply`                                                                                           | `invoice:read` + `invoice:corrections:write`                                    |
| Preview supplier billing corrections       | `POST /invoices/supplier-corrections/preview`                                                                             | `invoice:read` + `supplier:read`                                                |
| Apply supplier billing corrections         | `POST /invoices/supplier-corrections/apply`                                                                               | `invoice:read` + `supplier:read` + `invoice:corrections:write`                  |
| Preview a contact refresh                  | `POST /invoices/customer-corrections/preview`                                                                             | `invoice:read` + `directory:read`                                               |
| Apply a contact refresh                    | `POST /invoices/customer-corrections/apply`                                                                               | `invoice:read` + `directory:read` + `invoice:corrections:write`                 |
| Correct billing details                    | `POST /invoices/{id}/billing`                                                                                             | `invoice:corrections:write`                                                     |
| List invoice tags                          | `GET /invoice-tags`                                                                                                       | `invoice:read`                                                                  |
| Create, rename or recolor a profile tag    | `POST /invoice-tags`                                                                                                      | `invoice:write` + `invoice:read`                                                |
| Delete an unused profile tag               | `POST /invoice-tags/delete`                                                                                               | `invoice:write` + `invoice:read`                                                |
| Add or remove invoice tags                 | `PATCH /invoice-tags`                                                                                                     | `invoice:write`                                                                 |
| Preview an edit to an issued invoice       | `POST /invoices/{id}/corrections/preview`                                                                                 | `invoice:corrections:write`                                                     |
| Correct an issued invoice                  | `POST /invoices/{id}/corrections`                                                                                         | `invoice:corrections:write`                                                     |
| Preview a credit or cancellation           | `POST /invoices/{id}/credits/preview`                                                                                     | `invoice:read` + `invoice:credits:write`                                        |
| Issue a linked credit or cancellation      | `POST /invoices/{id}/credits`                                                                                             | `invoice:credits:write`                                                         |

The status selector, tag and search apply to the entire invoice list. `list_invoices` returns `issuedSummary` for all matching issued documents across pages, excluding drafts. `paymentCount` and `refundCount` count incoming payments and refunds separately on matching originals, excluding reversed entries. `count` counts documents, `grossHalere` sums their signed amounts, `paidHalere` sums active payments on matching original invoices, and `outstandingHalere` sums their remaining positive balances. Credits outside the filter still reduce the original balance. Overpayments never offset another invoice. The money aggregates are decimal integer strings to avoid lost precision. The four cards above the invoice list use this same result, including `unpaidCount`, `overdueCount` and `overdueHalere`. The outstanding and overdue cards link to the corresponding status while preserving the other filters. Desktop column preferences are local to the browser, user and profile.

The [floating action bar](../packages/ui/src/action-bar/action-bar.svelte) acts on the current page’s selected rows. It leaves focus on the checkbox when it opens. The Bits UI toolbar handles horizontal navigation, and the menu opens above it. Escape dismisses the active menu or dialog first. Clearing the selection returns focus to the last checkbox. Keep enough room below the footer on selectable pages so dismissing the bar at the bottom preserves the scroll position.

The app shows the newest issue date first by default, then drafts by last save. Issue time breaks same-day ties so a later correction does not change the order. Searches prioritize exact invoice numbers. REST and MCP keep their existing default ordering by last update or recurring date.

Use `sort` and `direction` together in the list URL, REST or `list_invoices`, e.g. `GET /api/v1/invoices?status=issued&sort=amount&direction=desc`. Valid keys are `number`, `symbol`, `customer`, `description` (first item), `tags`, `issueDate`, `dueDate`, `amount` (signed gross), `status` (overdue first ascending), `itemCount` and `saved`. PostgreSQL sorts before pagination, leaves missing values last and uses a unique ID as the final tie-breaker. Select a header to cycle through ascending, descending and default order. Switching sort resets the offset and keeps applicable filters. Omit both parameters to restore the default order.

`prepare_invoice_copy` returns the latest document as an unsaved draft with current supplier, dates and active contact. Review `warnings` about an archived contact, a VAT change or negative lines. Resolve them before saving with a fresh UUID and version 0. Credit notes cannot be copied.

The contact directory loads [customer rankings](../packages/core/src/customer-billing-operations.ts) as the charts approach the viewport. `read_customer_rankings` (`GET /api/v1/invoices/customer-rankings`) requires both `directory:read` and `invoice:read`. It returns up to five contacts by net invoiced amount after credits and five by positive outstanding balances. It follows `search` and `archived` across all pages and years.

The contact page at `/p/[slug]/kontakty/[id]` combines the directory record with `list_invoices` and [`read_customer_billing`](../packages/core/src/customer-billing-operations.ts). Both invoice operations match the profile and contact IDs. Renaming or archiving a contact preserves its history and the billing details on each invoice. A grant with only `invoice:read` can read the figures without access to directory notes.

The selected issue year applies to the monthly and annual totals. Balances and payment timing cover all years. The average uses the first day cumulative payments covered each invoice’s current positive total, relative to its due date. Drafts and reversed payments do not contribute to the summary.

See the [Czech migration guide](invoice-import.md) for a step-by-step import of historical invoices over MCP. `preview_invoice_import` accepts the proposed import with an optional `requestId`. It checks the source ID and proposed number against existing invoices and returns the billing snapshot, totals, number and symbol. REST also supports a watermarked PDF with no payable QR. The preview reserves nothing, so the insert still checks uniqueness. `import_invoice` accepts historical supplier and customer billing fields on a new document while checking the profile, linked customer, bank account format and catalog. Pass a historical account as `invoice.supplier.fields.bankAccount` with `invoice.bankAccountOverride: null`. It stays on that document, even if the current profile uses different accounts. An explicit override still requires a saved account. Normal issuance still validates the current supplier source. The profile lock serializes numbering and tag assignment. The request receipt covers original numbers, optional expected gross total, source identifiers and tags. A unique profile/source/external ID constraint guards against a second import with a different request ID. Exact-format historical numbers reserve the sequence through the highest match. The dashboard orders imported invoices by the historical issue date and retains the actual import timestamp for audit.

Historical imports and corrections to imported documents can carry discounts and rounding differences as separate rows with positive quantity and negative `priceHalere`. Keep the original VAT rate and provide `expectedGrossHalere` to catch mismatches. With signed lines the net must be positive and total VAT nonnegative. Ordinary drafts, issuance, recurring templates and catalog prices keep their nonnegative price requirement. Credits and cancellations for documents with signed lines are unavailable pending support for allocating those adjustments.

`correct_invoice_billing` applies a partial supplier or customer patch at a specific version. It shares the lock, history and credit checks with other corrections. Tags are independent of revisions. Filter `list_invoices` and `export_invoices` by exact case-insensitive `tag`, or look up a previous import with `list_invoices` by `source` and `externalId`. JSON results include current tags. PDF, mail, CSV and ISDOC omit internal import identifiers and tags.

`list_invoice_tags` returns the profile's `tags` and a list of `unused` names. To create a reusable tag, call `save_invoice_tag` with `{"tag":{"name":"Archiv","color":"#64748b"}}`. To rename or recolor it across all assigned documents, include `previous` with the exact name and color from the list. The operation moves assignments in one transaction. A name collision returns `duplicate` and a stale edit returns `conflict`. Refresh the list before trying again.

`update_invoice_tags` adds or removes assignments on up to 100 documents per call. Each document can have up to 20 tags. Removing the last assignment or deleting a draft leaves the tag available, including tags created during import. To remove an unused tag from the profile, pass its exact name and color in `tag` to `delete_invoice_tag`. This operation returns `conflict` if the tag changed or any document uses it.

Choose a UUID for a new invoice and use version zero. For previews, saves, issuance and corrections, pass the editable `invoice` object and the expected `version`. The invoice includes its profile ID. REST binds the outer profile ID to the grant and the document ID to the path. For each save, issuance or correction, generate a fresh UUID as `requestId`. Reuse it only to retry the same input after a lost response. If another edit has advanced the version, read the current document before retrying.

Read and preview return JSON by default. REST clients can request `Accept: application/pdf` for the same document. Browser PDF routes use the session, profile slug and the same checks. Previews never allocate a number. A correction preview shows the existing number with a watermark and no payable QR code.

To edit an issued invoice, use `read_invoice` to get its current fields and version. Pass the editable fields to `preview_invoice_correction` or `correct_invoice`. Include `bankAccountOverride` explicitly. A null value selects the account on the invoice's supplier snapshot. Granting `invoice:write` alone does not allow corrections. Previously connected applications need new consent for this scope.

Use `read_invoice` with a positive `version` to fetch a specific issued revision. The same parameter selects the revision for PDF downloads. Draft versions are unavailable for historical reads. The result includes `latestVersion` and the event history in reverse order. Correction events contain the [changed fields](../packages/core/src/invoice-changes.ts) with string values before and after the edit. Monetary values use haléře. Line numbers in `items` refer to the new revision, starting at one. Those in `removedItems` refer to the previous revision.

The optional `appearance` object accepts a versioned `template`, a named `color` and a `qrPayment` boolean. [Supplier settings](../packages/core/src/supplier.ts) define the palette, including the seven tag colors. The current designs (`classic-v3`, `compact-v2`, `bold-v2`) print optional supplier contact details with the address. `prepare_invoice` returns the profile defaults. Omitting `appearance` on an existing invoice preserves its saved selection. New documents, including duplicates, start with the current profile defaults. Older issued invoices without an appearance snapshot retain the legacy renderer.

Give visual changes a new template version and keep earlier versions available. Migration 0023 updates profile preferences from `classic-v2`, `compact-v1` and `bold-v1`, incrementing affected profile versions. It keeps existing invoices and drafts untouched. Coordinate the worker and web server update so both recognize the template names before new values are read or written.

The [QR Platba payload](../packages/core/src/payment-qr.ts) uses the selected invoice account, gross CZK amount and optional variable symbol. The renderer encodes the [SPD format](https://qr-platba.cz/pro-vyvojare/specifikace-formatu/) locally. Previews and drafts never contain a scannable payment request. A cash payment, invalid domestic account checksum, unrepresentable symbol or amount outside CZK 0.01–9,999,999.99 suppresses the code. Account validation cannot establish account ownership or existence.

### Invoice review

`read_invoice` returns the current `lockedAt`, `lockVersion` and lock history. Owners and accountants can call `set_invoice_lock` with the current document `version`, `lockVersion`, the desired boolean `locked` and a fresh UUID `requestId`. Each transition increments the lock version independently. Locking blocks correction previews and edits. The team can still record payments according to its usual permissions, export the document and make a separate credit. Unlocking leaves credit restrictions in place.

`list_invoice_notes` reads team notes on an issued document. Call `save_invoice_note` with `text`, a caller-generated UUID `noteId` and version zero to create an entry. Use its current version to edit it as the original author. Reuse an ID and payload for a retry. The [review operations](../packages/core/src/invoice-review-operations.ts) store notes outside invoice revisions, delivery payloads and exports. Each delegated action requires its own scope. Existing invoice grants alone do not include access to notes or permission to change locks.

[Numbering repairs](../packages/core/src/renumber-operations.ts) use a separate preview and confirmation for up to 50 invoices. The preview checks the entire proposed set, so number swaps work and duplicate symbols are visible. A stale selection or changed lock invalidates confirmation. The write transaction temporarily frees the moving numbers, preserves the original automatic sequence reservations and marks edited numbers for future sequence checks. The version history verifies any number or symbol transition against its correction receipt. An approved PDF uses the exact revision selected for delivery.

[Bulk customer corrections](../packages/core/src/customer-corrections.ts) compare selected fields against a saved, active customer and filter linked invoices by inclusive issue dates. Each confirmation checks the customer version and the invoice and lock versions before committing up to 50 selected changes. Both operations preserve payments and prior revisions. The tool registry and the executor require all scopes listed under `x-required-scopes` in OpenAPI. The singular key denotes the primary scope.

[Bulk supplier corrections](../packages/core/src/bulk-corrections.ts) require an owner. The two tools are `preview_bulk_supplier_corrections` and `apply_bulk_supplier_corrections`. Both require read access to invoices and the supplier profile. Applying also requires permission to correct issued invoices. Owners select billing fields from the profile or enter historical values for exactly those fields. Neither option changes profile settings, the VAT regime or payment details. The preview returns the supplier version and each document's revision and lock version. Confirmation checks the versions, date range, optional invoice number and tag again under the profile lock. It reconstructs the changes from the stored invoices and reviewed fields, then saves up to 50 revisions in a single transaction. A conflict aborts the entire batch.

A separate historical account correction uses only `fields: ["bankAccount"]` with an explicit Czech account in `overrides.bankAccount`. It applies to unlocked, fully settled bank transfer invoices with a positive amount and no credit or cancellation. Only select rows where the displayed account differs from the original. Pass each preview's `accountApproval` along with the revision and lock version. The server verifies the reviewed account change, selection and payment version again under the profile lock. It replaces the supplier snapshot account and clears the document override. Profile accounts and payment entries stay intact. Future PDFs and payment QR codes use the corrected account even if payments are later reversed.

### Recurring invoices

Call `preview_recurring_invoice` with the proposed template, including ID and version. Check expanded placeholders, totals, `nextDate` and `issuesOnSave` before using `save_recurring_invoice`. REST supports `Accept: application/pdf` for the preview. Neither representation saves a template or reserves a number.

The [recurring operations](../packages/core/src/recurring-operations.ts) use a caller-generated template UUID and version 0 for creation. Refresh the version before changes. A schedule belongs to the billing profile and keeps running after sign-out or disconnection of the client that set it up. Owners and clerks can change it. Integrations need explicit permission to schedule invoices.

Schedules use Prague calendar days. For months, the [calendar](../packages/core/src/recurring-calendar.ts) keeps the requested day across shorter months. Month-end mode starts at the end of the selected month. The optional end date is inclusive. When the next issue date is today, creating, resuming or saving an active schedule issues an invoice immediately. Resuming skips past dates. Deleting a template stops issuance and hides it while preserving the original links. Use `list_invoices` with `recurringId` for the history. The forecast sums net amounts for matching active templates from today through the end of the twelfth displayed month.

Each issue uses current supplier and customer details, default appearance and the saved line prices and payment terms. An explicit bank account must still be available. The worker expands `{datum}`, `{mesic}`, `{rok}`, `{obdobi}` and `{minule_obdobi}` in names, descriptions and notes using the scheduled issue date. An archived customer, changed VAT payer status or invalid invoice blocks the template for review. Edit and save it to resume.

Graphile Worker checks the indexed schedule every minute. After downtime it processes at most 50 templates per tick, one outstanding date per template, oldest first. Under the same profile lock as manual issues, it rechecks the template version and state. Number allocation, the invoice, the audit entry and advancing the schedule commit together. A unique profile, template and scheduled date key survives later changes to the invoice date. Automatic issuance does not queue mail or need SMTP.

### Credit notes and cancellations

Use **Upravit** to revise an ordinary issued invoice. For a subsequent discount, return or cancellation, use **Vystavit dobropis** on a VAT invoice or **Stornovat** on a non-payer's invoice. Both issue a new document in the profile's sequence. Leave the suggested amounts for a full reduction or lower individual amounts and use zero to omit a line. Each original can have several reductions. An issued credit and its referenced invoice revision are fixed. Further credits may use the remaining amounts.

The [operation](../packages/core/src/invoice-operations.ts) is available to owners and clerks. API clients need separate consent for `invoice:credits:write`. Fetch `read_invoice` first and review `creditable`, `credits` and `settlement`. Call `issue_credit_note` with the original ID, current `version` and `paymentVersion`, a fresh `requestId`, `reason`, `issueDate`, `taxDate` (empty for non-payers) and `lines`. Each selected line takes its original `id` and a positive `netHalere` excluding VAT. Omit unselected lines. Use the same request ID only for a retry of the same request.

The profile lock serializes numbering and balance changes. [Line calculations](../packages/core/src/invoice-credit.ts) subtract the VAT on the remaining net amount from the remaining VAT on that line. This preserves the final haléř across successive discounts. The signed totals and original positive allocations are stored on the new document. It has no payment QR code. The original PDF and its original payment instructions remain available. The operation sends no email and moves no money.

The VAT fields are based on [sections 42 and 45 of the Czech VAT Act](https://e-sbirka.gov.cz/sb/2004/235?odkazId=214758685). The scope is a reduction of one domestic CZK invoice using the original parties, rates and VAT regime. Review correction dates, tax treatment and delivery obligations with an accountant before production use. Tax increases, changes of VAT status, corrections of incorrectly declared tax and bad-debt relief need separate review.

Use `preview_credit_note` with the proposed `issue_credit_note` input. The request ID is optional for preview. Review the proposed number, signed totals and balance before and after the reduction. Issuance rechecks the original version and payment version. Preview never reserves a number or makes a refund.

### Accounting exports

`export_invoices` and `POST /api/v1/invoices/export` use the same `invoice:read` permission as the list. Send `from` and `to` as inclusive ISO dates. Optional filters include `dateBy` (`issue` or `tax`), `status` (`issued`, `unpaid`, `overdue` or `paid`) and `search`. JSON results include `items` with settlement summaries, the full `total`, `grossHalere` as a decimal integer string and a `snapshot`. They omit payment entries and their notes.

To export specific issued documents, include `selected` with 1–100 distinct `{id, version}` pairs from `list_invoices`. The same selection works for the preview, JSON pages and file downloads. Each document must match the current profile, revision, period and filters. A missing, changed, excluded or draft document rejects the entire selection with `conflict`. Results keep the usual date and invoice number order.

Use `offset` and `limit` (default 50, maximum 100) for JSON pages. Pass the entire original selection, filters and `snapshot` on subsequent requests. A changed selection, revision or payment returns HTTP 409. Restart from the first page after reviewing the new totals.

For a complete [file download](accounting-exports.md), add `?format=bundle`, `pdf`, `isdoc`, `csv` or `excel` to the REST endpoint and omit pagination fields. The browser requires the snapshot from its preview. REST clients may supply it too. Each page rechecks access and the snapshot. Rendering starts after the read transactions finish. The server buffers the complete response, sets `Cache-Control: private, no-store` and discards the files after the request.

`preview_accounting_export` uses the export filters without replacing the last complete file. For an unfiltered issued period up to 5,000 documents, check `comparison` for an earlier export. Page through `comparison.changes` with `offset` and `limit`, passing back `snapshot` and `comparison.exportedAt` as `exportedAt`. Compare `previousNumber` with the current number after renumbering. A conflict requires a new preview.

The [accounting comparison](../packages/core/src/accounting-operations.ts) stores the last complete file's document IDs, numbers and revisions by profile, inclusive date range and date basis. Only a file rendered for all issued documents without search, a tag or an explicit selection can replace that inventory. Selected exports leave it untouched even if every document in the period was selected. The server checks authorization and the snapshot again before recording a complete export. Payment-only changes invalidate a stale download preview but do not appear in the revision comparison.

### Invoice email

The [email operations](../packages/core/src/invoice-email-operations.ts) share authorization and validation across the web, REST, MCP and WebMCP. Owners and clerks can send. All profile members can view correspondence. OAuth clients need separate consent to send invoices, send reminders and read messages. Existing invoice grants confer neither permission.

| Operation                  | REST path under `/api/v1`          | Required scope        |
| -------------------------- | ---------------------------------- | --------------------- |
| `prepare_invoice_email`    | `GET /invoices/{id}/email`         | `invoice:send`        |
| `send_invoice_email`       | `POST /invoices/{id}/emails`       | `invoice:send`        |
| `retry_invoice_email`      | `POST /invoices/{id}/emails/retry` | `invoice:send`        |
| `prepare_invoice_reminder` | `GET /invoices/{id}/reminder`      | `invoice:remind`      |
| `send_invoice_reminder`    | `POST /invoices/{id}/reminders`    | `invoice:remind`      |
| `list_invoice_emails`      | `GET /invoices/{id}/emails`        | `invoice:emails:read` |

Prepare uses the invoice's customer email and the current profile template for that message type. The [shared renderer](../packages/core/src/invoice-email.ts) expands `{číslo}`, `{částka}` and `{splatnost}` in subjects and bodies. Invoice templates receive the total, reminders the outstanding balance. Credits, cancellations and credited originals retain their own wording. The composer separately reads the contact with directory access and offers an updated address for one message. The sender must select it explicitly. Replies go to the supplier email in settings, falling back to the invoice's saved supplier address. A missing reply address must be filled in before sending. The worker always uses the configured From mailbox.

Send the reviewed `version`, `recipient`, `subject`, plain-text `message`, `replyTo`, `expectedFromAddress` (copy `fromAddress` from prepare) and a fresh UUID `requestId`. Include the exact `creditVersion` if returned by `prepare_invoice_email`. A stale invoice, credit history or sender returns a conflict. Prepare and review again before sending. Reuse the same input and request ID on a lost response. An identical request returns its receipt. A second pending send to the same recipient for the same revision is rejected. Each profile can queue 100 messages per rolling 24 hours, including manual retries. Further requests return HTTP 429.

A 201 response means the request was queued. For invoice emails, the [worker](../apps/worker/src/delivery.ts) loads the exact revision and renders the attachment in memory with its saved logo and stamp. Only one worker can claim the SMTP handoff. Processing errors before handoff and explicit temporary rejections allow up to five attempts. A successful SMTP response sets `sent`. A definite failure sets `failed`. Retry with `deliveryId` and a new `requestId` to queue a new attempt using the same message and revision. An ambiguous handoff sets `unknown` and requires checking with the recipient before deliberately sending another message.

A verified permanent failure after SMTP acceptance changes `sent` to `bounced` through the [operator command](self-hosting.md#record-a-returned-message). Keep the original `sentAt` and the time of recording in `bouncedAt`. The invoice list exposes only the latest warning per document, without message text or addresses. The detail shows the full history with `invoice:emails:read`. A new send to a corrected address creates another receipt. A message accepted by SMTP may still fail later.

### Overdue reminders

An explicit send is available after the due date in Prague while the invoice has a positive balance. The prepared message uses the outstanding amount and the payment details saved on the invoice. Reminders omit the PDF because its QR code can still request the original total. Check for recent or uncertain deliveries and unrecorded payments before sending.

In addition to the email fields, echo `paymentVersion`, `outstandingHalere` and `lastReminderId` from preparation. Use `null` for the first reminder. A changed revision, payment ledger or newer reminder invalidates the review. Before each SMTP attempt the worker checks the revision, balance, payment version and reply address again. A stale reminder becomes `cancelled`. Prepare a fresh reminder after a failed or cancelled attempt. Invoice email retries apply only to messages with a PDF. Both kinds share the same history and daily limit.

## Access and delegation

A login identifies a person. An invoicing profile identifies one supplier, such as a sole trader or a company. The first profile starts with just its owner. A person joining by invitation can skip profile creation. Keep the login name and supplier name independent after setup.

The [auth configuration](../packages/core/src/auth.ts) requires mailbox verification on registration and on the next password sign-in for existing unverified users. Better Auth stores hashed six-digit codes for ten minutes with a five-attempt limit. The [account forms](../apps/app/src/lib/server/email-challenge.ts) bind verification and recovery to separate short-lived HttpOnly cookies. A duplicate registration cannot verify the original account. Verification resumes onboarding, the invitation or the requested application route. Password recovery revokes active sessions and requires a fresh sign-in.

The app sends account messages through the [shared SMTP transport](../packages/core/src/smtp.ts). Codes stay out of URLs and the persistent invoice queue. Reset requests show the same next step for registered and unknown addresses. Owners can copy a 48-hour invitation link even when SMTP fails. The recipient must sign in with the verified email on the invitation and explicitly accept it.

Each profile uses a Better Auth organization internally. Inviting an accountant to a sole trader's profile keeps its ID, invoice history and settings intact. A role applies only to the profile named in the invitation. Show the selected profile and role in the switcher.

The [profile layout](../apps/app/src/routes/p/%5Bslug%5D/+layout.server.ts) resolves `/p/[slug]` against the signed-in user's memberships. Each section has its own SvelteKit route. Directory filters and pagination live in the query string. New profiles use a slug derived from the name, adding a numeric suffix only when needed. Changing the supplier name leaves the address unchanged. Owners can save the slug, switcher icon and supplier details in one transaction under **Nastavení → Fakturační profil**. Personal details and the password live under **Nastavení → Osobní účet** across all businesses. Switching businesses keeps the current settings section when the user has access and otherwise opens **Váš přístup**. The update checks the original slug and, for icon changes, the original icon ID. A new upload replaces the thumbnail and rotates the ID. Each request for a business icon checks current membership. Personal photos remain private to the user. The database reserves current and former slugs for the same profile. Previous addresses redirect to the current slug with the path and query intact. Legacy links with `business` and `view` redirect after the same membership check.

The invoice, customer, catalog and recurring lists accept a URL `limit` of 10 (default), 25, 50 or 100. Changing the size resets `offset` and preserves filters. The browser remembers explicit choices per user, profile and list. Links with an explicit size or offset take precedence. Lists use server pagination. Recurring forecasts still cover all matching schedules.

The initial document includes the first visible rows. Hydration reuses the remote query results. Section changes recheck profile membership. Returning to a cached list refreshes the rows, including on history traversal. [Read instrumentation](../apps/app/src/lib/server/read-request.ts) shares the identity lookup only within one GET. `Server-Timing` separates session lookup, profile discovery and individual operations, which may overlap. Reads taking at least 500 ms log timings and pool counts without URLs or record data.

[Operation execution](../packages/core/src/operations.ts) logs successful top-level audited transactions taking at least 500 ms. The phases measure pool acquisition and BEGIN, authorization including any row lock waits there, the operation, audit insertion and COMMIT including the driver round trip and pool release. A slow final phase alone cannot isolate disk latency. Nested savepoints do not commit independently.

Each tab uses the profile in its URL. An inaccessible profile returns 404 even when the session has another default. Operations and agent tools still use the organization ID and check membership on every request.

Permission discovery needs a single nonlocking SELECT. Top-level UI reads that combine authorization and business data run in PostgreSQL `REPEATABLE READ READ ONLY` transactions. The access check and the result see the same committed snapshot, without row locks that could require a WAL flush. An in-flight read can finish against that snapshot. The next operation checks access again. Mutations and audited tool calls still lock rows and commit their audit events atomically. Nested calls inherit the outer transaction's isolation and retain locking.

Owners manage invitations and access. Owners and clerks can manage drafts, issue invoices, edit issued invoices, email them and send overdue reminders. Accountants can read and export invoices, change manual locks and add or edit their own internal notes. The owner manages accounting preferences. All three roles can see earlier invoices and internal notes in the profile. Explain this before inviting someone. A clerk can see whether an invoice is paid without seeing the underlying bank transaction.

An agent can perform any action the person can perform, including issuing, sending and reconciling invoices, within the permissions they grant. Bind each grant to one organization. Check current membership, role and grant when listing tools and again on every call. No extra approval is required solely because an agent made the request. Record the organization, person, integration, interface and affected record in the audit history.

## Supplier settings

Every profile starts with its organization name and version zero. The first save creates the settings row. Subsequent writes require the exact version the owner edited. Updating the name and the settings is atomic. A stale browser must reload the current version before making further changes.

New profile owners can complete a two-step [setup](../apps/app/src/lib/settings/ProfileSetup.svelte) at `/p/[slug]/zacit`. Invitees skip it. The form uses the same validation, explicit save and version checks as supplier settings. Derive readiness from the stored billing fields. Allow partial drafts and previews, then require supplier details at issuance. A bank account is required only for transfers.

Owners manage the default and additional CZK accounts in bank settings. A new invoice copies the default account into the supplier snapshot. An editor can choose a different saved account for that invoice alone. The server verifies each new choice against the profile and preserves previously saved choices even after removal. A null `bankAccountOverride` uses the embedded default. Copies start with the current profile default.

The supplier and bank forms validate edits locally. Only an explicit submission writes settings. Edits made while a save is in progress stay in the form until the next submission. Leaving the page or switching profiles prompts the user to keep editing or discard unsaved changes.

The supplier and customer forms use a [public ARES lookup](../packages/core/src/ares.ts) by registration number. Clicking **Načíst z ARESu** fills the form immediately. The group VAT placeholder `SKUPINOVE_DPH` maps to an empty DIČ on lookup and customer creation. Supplying the marker in a customer update preserves an existing DIČ. An explicit empty string clears it. The VAT choice, fields missing from the response and edits made while waiting stay intact. Saving remains a separate action. Invoice numbers shown in settings are examples. Issuance allocates them within the profile and year.

The last-number helper recognizes a prefix, the current four-digit year, an optional separator and one to six sequence digits. Number and variable-symbol previews share the issuance formatter. New manual lines use the profile unit. Catalog lines carry their own unit. The public introductory text (`intro`) is part of each invoice and recurring template. Send an empty string to clear it.

Accounting preferences use a separate versioned row per profile. The accounting method and flat-tax band are optional. Only the preferred file format is included in the team's export preview. VAT status comes from the existing supplier settings.

## Invoice lifecycle

Keep the number, dates, currency, totals and organization and customer IDs in relational columns. The [invoice schema](../packages/db/src/invoices.ts) stores copies of the supplier, customer and line items as JSONB. Each line item has its own description, quantity, unit, price and VAT rate, even when linked to the catalog.

Calculate totals locally as the user edits. Keep saving a draft, previewing a PDF and issuing an invoice separate. A preview uses the current form values, including unsaved edits, without creating a draft, changing its version or reserving an invoice number.

The browser previews drafts and work in progress. Issued invoices and earlier revisions download as PDFs. Issuing an invoice validates and numbers it in one action. Sending it requires a separate action.

1. **Draft.** Keep references to the customer and catalog items for navigation and reporting. Copy supplier, customer, bank, tax and line item details into the draft. Changing the directory leaves existing drafts intact. Show a diff before explicitly refreshing selected details. Require the expected draft version on edits.
2. **Issue.** Drafts have no invoice number. In one PostgreSQL transaction, check the version, allocate a number from the organization's series, freeze the invoice revision and record the audit event and idempotency key. Retrying the same request returns the same invoice while that version is current. Reusing the key with different input fails.
3. **Correct.** Reuse the editor and validate the same fields as at issuance. When the user explicitly saves an edit, keep the full previous revision in `invoice_change.previous_invoice` and update the invoice, search fields and totals in one transaction. Keep the ID, number, original series year and sequence, variable symbol and issuance timestamp even when the issue date moves to another year. Reject stale and empty edits. Show the previous and new values in the history. Saving a revision neither sends email nor creates a separate credit note.
4. **Render.** The [document package](../packages/documents/src/index.ts) renders the selected template and streams PDFs from Gotenberg. The browser and REST share the same [adapter](../apps/app/src/lib/server/invoice-pdf.ts). The renderer loads the logo and stamp attached to the selected revision as PNG images. If a referenced image is unavailable the request fails so a download cannot silently omit it. Cinkbot does not retain generated PDFs or promise byte-identical regeneration.
5. **Send.** Store the approved message and revision in `invoice_delivery` and enqueue its ID through Graphile Worker in the same database transaction. Render and send outside the transaction. Keep email history separate from edits and link to each sent revision. See [invoice email](#invoice-email).

Use exact decimal arithmetic for quantities, prices and tax calculations. Store final CZK amounts in haléře. Track issuance, delivery, settlement and payment review independently. An issued invoice is overdue only when it has a positive outstanding balance and its due date is before today in Prague.

The [draft calculations](../packages/core/src/draft-totals.ts) currently assume net prices, a caller-supplied whole VAT percentage and quantities with up to three decimal places. They round the net amount half up per line, then round that line's VAT to one haléř. Review these assumptions before production use. The [snapshot helpers](../packages/core/src/draft-snapshots.ts) copy allowlisted fields, compare source versions and apply only reviewed changes.

### Profile logos and stamps

Owners can upload a logo and a separate image for **Razítko a podpis** in **Nastavení → Vzhled faktur**. This optional image can contain a stamp, a handwritten signature or both. It appears once below the final total in every invoice design. It does not digitally sign the PDF. Anyone who receives the document can extract the image. Only upload artwork intended for these recipients.

The owner can preview an upload in memory before saving it. The [supplier operation](../packages/core/src/supplier-operations.ts) checks permissions and the profile version before processing the file. The [image decoder](../packages/core/src/logos.ts) limits input to 2 MiB and 16 megapixels, strips metadata and produces a PNG that fits within 840 × 280 pixels. SVG uploads must be self-contained and cannot include scripts, embedded images or external references.

The [object store](../packages/core/src/logo-storage.ts) uses a private key derived from the organization ID and the normalized image digest. The profile and each invoice store separate digests in `appearance.logoId` and `appearance.stampId`. Each field accepts its own saved reference, the corresponding current profile reference, or null to hide the image. Scheduled invoices use the profile at issuance. Replacing or removing an image leaves earlier objects intact. The bucket has no automatic expiry. Any future cleanup must account for saved drafts, issued revisions and uploads whose database transaction failed.

## Dashboard

All three roles can read the [profile dashboard](../packages/core/src/dashboard-operations.ts). The page uses a SvelteKit remote query. API clients use `GET /api/v1/dashboard` and MCP and WebMCP clients use `read_dashboard`. The dedicated `dashboard:read` permission includes summary amounts, customer names and invoice references. Opening a full record or recording a payment requires its own permission.

The dashboard groups the latest issued versions by issue date and active payments by payment date, even across years. Calendar boundaries use Prague time. The server returns all twelve months of the current year and five calendar years including the current year. The UI sums the months into quarters. Aggregate amounts are decimal strings in whole haléře to preserve precision. Outstanding and overdue balances span all years and exclude overpayments. When a refund is due, the dashboard shows the total overpayment and up to four of the oldest affected invoices. The refund shortcut checks the current balance before opening. Customer rankings use the latest invoiced name for each customer this year. Follow-up suggestions exclude archived customers and require more than 60 days since the last invoice.

## Payments

Owners and clerks can record payments on issued invoices and reverse mistakes. All three profile roles can read the manual payment history, including internal notes. The [payment operations](../packages/core/src/invoice-payment-operations.ts) use separate delegated scopes. Existing grants do not gain access to individual payments automatically.

| Operation                 | REST path under `/api/v1`              | Required scope           |
| ------------------------- | -------------------------------------- | ------------------------ |
| `list_invoice_payments`   | `GET /invoices/{id}/payments`          | `invoice:payments:read`  |
| `record_invoice_payment`  | `POST /invoices/{id}/payments`         | `invoice:payments:write` |
| `reverse_invoice_payment` | `POST /invoices/{id}/payments/reverse` | `invoice:payments:write` |

With `invoice:read`, the current invoice detail and list rows include a `settlement` summary. Drafts and superseded revisions have a null summary. The `unpaid` list filter includes partial payments. The `paid` filter includes settled invoices and overpayments. A credit note and a fully offset invoice with no net payment have the status `credited` and appear in the issued list, outside the paid and unpaid filters. The invoice amount and PDF, including the QR code, always reflect the selected invoice revision. Check the balance before sending a payment request.

[Quick actions](../apps/app/src/lib/invoices/InvoiceQuickActions.svelte) reuse the invoice dialogs from the invoice list, contact detail and dashboard. Keep the dialog outside the row so it can finish even when a payment removes the invoice from the selected filter. Refresh the list and its totals after a write and preserve the versions the user reviewed while a dialog is open.

Read the current invoice or payment list and supply the invoice `version`, `settlement.paymentVersion` as `paymentVersion` and a new UUID `requestId` for each write. Reuse that UUID only for an identical retry. A conflicting version requires another read. For a payment, supply a positive integer `amountHalere` up to the outstanding balance, `paidOn` as a calendar date no later than today in Prague, `method` (`bank` or `cash`) and an optional internal `note`. For a reversal, supply the original `paymentId`. Neither operation moves funds.

Payments belong to the invoice across revisions. Each payment, refund, reversal and credit advances the payment version independently of invoice edits. A credit reduces the collectible amount. If receipts exceed this amount, record money already returned using `record_invoice_payment` on the original invoice with `refund: true` and a positive amount up to the overpayment. Reversing a payment cannot leave more active refunds than receipts. Only active payments count toward the balance. A correction can reopen a paid invoice or result in an overpayment. Reversals retain the original record and the actors and timestamps of both actions.

### Test transactions

The [test inbox](../packages/core/src/bank-operations.ts) requires `CINKBOT_TEST_TRANSACTIONS=1` and the profile owner's UI session. The `bank:manage` permission cannot be delegated. Invoice readers see their usual balance and payment details under their existing permissions. The transfer identifier, destination account on the receipt and discrepancy stay in the owner inbox.

An incoming CZK transfer must name one of the profile's registered accounts. Exactly one issued original must have the supplied variable symbol. Automatic matching also requires a bank transfer to the account saved on that invoice, a payment date on or after issue and an exact match to the positive outstanding balance after credits, payments and reversals. The import never takes a target invoice ID.

For CZK 9,000 against CZK 9,600 the inbox records both figures and leaves the invoice unchanged. The owner can ignore the receipt or select an open invoice, check its current balance and confirm the full amount. A confirmed excess creates a refundable overpayment. The review checks both invoice and payment versions before posting.

The profile write lock serializes receipts and manual payments. The receipt and any payment commit in one transaction. Each profile and source has a unique external transaction ID per receipt. An identical retry returns the existing result, including after review or payment reversal. Changed data under the same ID produces a conflict. Live Air Bank notifications remain planned.

## Team notifications

The [feed](../packages/core/src/notification-feed.ts) derives active events from delivery attempts, balances, blocked schedules and unresolved test payments. The last category requires both an owner session and test mode. A reminder becomes eligible the next Prague calendar day if the invoice is still overdue and outstanding. Opening an event records its first open time for that membership. The underlying problem requires its own action. Deleting a membership clears receipts and subscriptions.

The [digest scheduler](../packages/core/src/notification-digest.ts) queues a lower-priority job per opted-in membership during the Prague 07:00 hour. A job carries only the membership ID and day. It checks access, verified email and current preferences, claims unseen events once and rechecks the active unread set before SMTP. A definite temporary rejection allows another attempt the next morning. An uncertain handoff cannot cause an automatic duplicate. Summaries contain counts and a profile link.
