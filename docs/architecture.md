# Application architecture

Cinkbot will use a modular monolith. One SvelteKit server will handle the app, HTTP API and agent connections. A separate worker will run background jobs. Both will use the same TypeScript business logic and PostgreSQL database.

The [app](../apps/app) uses Better Auth for accounts and organization membership. The page loader reads the current [invoicing profile](../apps/app/src/lib/business.remote.ts). Login, onboarding and membership changes use SvelteKit form actions. Supplier settings use a [remote query and command](../apps/app/src/lib/supplier.remote.ts). The native form fallback calls the same operations. The [roadmap](roadmap.md) tracks the remaining features.

## Workspace and deployment

Keep one pnpm and Turborepo workspace on Node.js 24 with strict TypeScript. The website and application share design assets and deploy independently. The static website must build without application credentials or a database.

| Workspace            | Responsibility                                                                 |
| -------------------- | ------------------------------------------------------------------------------ |
| `apps/web`           | Static Czech website built with Astro and Tailwind CSS 4                       |
| `apps/app`           | SvelteKit with adapter-node, Svelte 5, authentication and interface adapters   |
| `apps/worker`        | Graphile Worker jobs for email, reminders and bank notifications               |
| `packages/ui`        | Design tokens, fonts, artwork, responsive layouts and shadcn-svelte components |
| `packages/core`      | Business operations, permissions, invoice calculations and payment matching    |
| `packages/db`        | PostgreSQL schema, migrations and queries using Drizzle ORM and pg             |
| `packages/documents` | Versioned HTML and CSS templates, payment QR codes and Gotenberg rendering     |

Docker Compose will run the app, worker, PostgreSQL, Gotenberg and S3-compatible storage for self-hosting. The marketing site is optional.

## One operation per business action

Define each business action in `packages/core` first. An operation declares a name, description, required permission, read or write behavior, Zod 4 input and output schemas, and a handler. Keep framework imports and HTTP responses in the adapters.

| Interface | How it calls the operation                                                                     |
| --------- | ---------------------------------------------------------------------------------------------- |
| Web app   | SvelteKit remote functions call the server-side handler directly                               |
| REST API  | Versioned routes under `/api/v1` map requests and errors to HTTP and expose OpenAPI contracts  |
| MCP       | The official TypeScript SDK exposes authorized tools at `/mcp` using Better Auth MCP and OAuth |
| WebMCP    | Supported browsers register tools for the current session and call the server to execute them  |

Derive tool schemas and API contracts from the same definitions. For example, the web form, REST route and `issue_invoice` tool all call the same operation. It checks permissions, validates input and output, and records changes in one transaction. Return structured errors so callers can distinguish invalid input, stale versions and uncertain outcomes.

## Access and delegation

A login identifies a person. An invoicing profile identifies one supplier, such as a sole trader or a company. The first profile starts with just its owner. A person joining by invitation can skip profile creation. Keep the login name and supplier name independent after setup.

Each profile uses a Better Auth organization internally. Inviting an accountant to a sole trader's profile keeps its ID, invoice history and settings intact. A role applies only to the profile named in the invitation. Show the selected profile and role in the switcher. Pin the profile ID in each tab and check membership on every operation, even when the session has a different default profile.

Owners manage invitations and access. When invoicing ships, clerks will issue invoices and accountants will read and export them. Both roles will see earlier invoices in that profile. Explain this before inviting someone. A clerk can see whether an invoice is paid without seeing the underlying bank transaction.

An agent can perform any action the person can perform, including issuing, sending and reconciling invoices, within the permissions they grant. Bind each grant to one organization. Check current membership, role and grant when listing tools and again on every call. No extra approval is required solely because an agent made the request. Record the organization, person, integration, interface and affected record in the audit history.

## Supplier settings

Every profile starts with its organization name and version zero. The first save creates the settings row. Subsequent writes require the exact version the owner edited. Updating the name and the settings is atomic. The editor serializes saves and protects unsaved changes on navigation. A stale browser must reload the current version before making further changes.

An owner can request a [public ARES lookup](../packages/core/src/ares.ts) by registration number. The response is a preview. Applying it leaves the VAT choice and missing fields intact. Invoice numbers shown in settings are examples. Issuance will allocate them within the profile and year.

## Invoice lifecycle

Keep the number, dates, currency, totals and organization and customer IDs in relational columns. Store supplier, customer, payment and appearance snapshots as validated JSONB on the invoice revision. Each line item has its own description, quantity, unit, price and VAT rate, even when linked to the catalog.

1. **Draft.** Keep references to the customer and catalog items for navigation and reporting. Copy supplier, customer, bank, tax and line item details into the draft. Changing the directory leaves existing drafts intact. Show a diff before explicitly refreshing selected details. Require the expected draft version on edits.
2. **Issue.** Drafts have no invoice number. In one PostgreSQL transaction, check the version, allocate a number from the organization's series, freeze the invoice revision and record the audit event and idempotency key. Retrying the same request returns the same invoice. Reusing the key with different input fails. Preserve prior revisions when correcting an invoice.
3. **Render.** Save the template version, display options and immutable logo reference with the revision. Keep referenced templates and assets available. Render PDFs on demand with Gotenberg for download, email and export. Stream the result or attach it in memory. S3 stores uploads such as logos. Cinkbot does not retain generated PDFs or promise byte-identical regeneration.
4. **Send.** Record the delivery request and enqueue the job in the same database transaction. The worker renders the requested revision and sends it outside the transaction. Track delivery separately so a failure can be retried without issuing another invoice.

Use exact decimal arithmetic for quantities, prices and tax calculations. Store final CZK amounts in haléře. Track issuance, delivery, settlement and payment review independently. Derive overdue status from the due date and outstanding balance.

## Payments

Start with bank email notifications. Deduplicate incoming events and automatically match only an unambiguous reference and amount for the right business and account. A payment of CZK 9,000 against CZK 9,600 stays pending review. Only an authorized reconciliation changes the balance. Replaying a notification must never create a second payment or alert.
