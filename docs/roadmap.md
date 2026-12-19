# Implementation roadmap

Accounts, app navigation, supplier settings and the directory are in place. Shared drafts are next. Build each feature through the [shared operations](architecture.md#one-operation-per-business-action). Use Vitest for business rules and integration tests against PostgreSQL, and Playwright for phone and desktop workflows.

## 1. Accounts and businesses

The SvelteKit app includes Better Auth sign-in, organizations, invitation links and roles. The shared core and database packages provide the business profile operation and PostgreSQL migrations. See [local setup](../README.md#run-the-app). Email delivery and mailbox verification remain follow-up work before a public launch.

**Verify** that one person can switch between two businesses and that another member cannot access a business by guessing its ID. Revoking membership must take effect on the next request.

## 2. App navigation and supplier settings

The responsive navigation includes a profile switcher, page search and the invoice submenu. Settings cover team access, supplier and VAT details, one domestic bank account, due dates, numbering and the default email text. Owners can preview public ARES details before applying them or enter their data manually. The number preview does not reserve a number. Invoice allocation and bank synchronization belong to later stages.

**Verify** that a user can set up a business on a phone and navigate settings with a keyboard. One login should be able to manage a private sole trader profile and a shared company. Inviting a colleague to the company must leave the private profile untouched.

## 3. Customers and catalog

The directory supports manual customer entry, ARES previews, duplicate IČO checks, reusable items, search, archiving, restoration and CSV export. Phone layouts show labeled values and direct contact links. The [directory interfaces](architecture.md#directory-interfaces) expose customer and catalog operations through REST, MCP and WebMCP.

**Verify** that manual entry works when ARES is unavailable. Test the same permitted and denied requests across interfaces, including a revoked integration grant.

## 4. Shared invoice drafts

Pure functions cover initial CZK and VAT calculations, detached copies of billing details and selective refresh. Design the mobile editor, detail and preview. Add versioned draft storage and connect these functions to shared operations and the editor.

**Verify** that an agent can create a draft for 18 people at CZK 700 each and a person can review CZK 12,600 on the web. After the person edits it, a stale agent write must return a conflict. Directory updates must leave the draft unchanged until accepted.

## 5. Issuing, PDF and email

Implement numbering, immutable revisions, corrections, logo uploads, templates and payment QR codes. Add Gotenberg and a worker for email deliveries.

**Verify** that concurrent requests cannot issue the same draft twice. An authorized agent can issue and send autonomously. A failed delivery can be retried with the original invoice number. Changing the supplier, logo or template leaves the issued revision intact. Generated PDFs never enter object storage.

## 6. Payments and receivables

Add manual settlement, bank email ingestion, matching, discrepancy review, outstanding balances, reminders and the dashboard.

**Verify** exact matches, duplicates, partial payments and overpayments. A mismatch must stay visible for review without marking the invoice paid. Users who can see invoice status but lack bank access must receive no bank transaction details.

## 7. Exports and standalone deployment

Add accounting exports and finish the Docker Compose setup. Document configuration, migrations, backup and recovery.

**Verify** a clean installation and restore from backups of PostgreSQL and uploaded assets. Issue, send, reconcile and export an invoice on the restored installation without relying on cinkbot.cz.
