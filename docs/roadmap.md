# Implementation roadmap

The app supports shared drafts, scheduled and manual issuance, revision history, on-demand PDF generation, linked credit notes and cancellations, invoice email, manual payments and refunds, overdue reminders and a profile dashboard. Build each feature through the [shared operations](architecture.md#one-operation-per-business-action). Use Vitest for business rules and integration tests against PostgreSQL, and Playwright for phone and desktop workflows.

## 1. Accounts and businesses

The SvelteKit app includes Better Auth sign-in, organizations, invitation links and roles. The shared core and database packages provide the business profile operation and PostgreSQL migrations. See [local setup](../README.md#run-the-app). Users can edit their own display name and private photo and change their password independently of the selected business. Email verification and password recovery use one-time codes. Invitations go to the requested mailbox and require a verified address. Before public launch, test account emails with the production sender.

**Verify** that one person can switch between two businesses and that another member cannot access a business by guessing its ID. Revoking membership must take effect on the next request.

## 2. App navigation and supplier settings

The responsive navigation includes a profile switcher, page search and the invoice submenu. Settings cover team access, supplier and VAT details, a default bank account and additional domestic accounts, due dates, numbering and the default email text. After creating a profile, owners can use the two-step setup, fill billing details directly from ARES or enter them manually. Owners can defer setup and resume from the overview. The number preview does not reserve a number. The invoice sequence advances on issuance. Bank synchronization belongs to stage 6.

**Verify** that a user can set up a business on a phone and navigate settings with a keyboard. One login should be able to manage a private sole trader profile and a shared company. Inviting a colleague to the company must leave the private profile untouched.

## 3. Customers and catalog

The directory supports manual customer entry, ARES autofill, duplicate IČO checks, reusable items, search, archiving, restoration and CSV export. Phone layouts show labeled values and direct contact links. The [directory interfaces](architecture.md#directory-interfaces) expose customer and catalog operations through REST, MCP and WebMCP.

**Verify** that manual entry works when ARES is unavailable. Test the same permitted and denied requests across interfaces, including a revoked integration grant.

## 4. Shared invoice drafts

The responsive editor supports customer and catalog selection, due dates, CZK and VAT totals, explicit saves, duplication and previews. Each versioned draft stores its own billing details. A comparison shows changes to the supplier, customer and catalog before the user applies them. The detail page shows the current document and its history.

**Verify** that an agent can create a draft for 18 people at CZK 700 each and a person can review CZK 12,600 on the web. After the person edits it, a stale agent write must return a conflict. Directory updates must leave the draft unchanged until accepted.

## 5. Issuing, PDF and email

Issuance assigns a number per profile and year. The editor saves corrections as revisions under the same number. History shows field changes and links to previous PDFs. Gotenberg renders versioned templates on demand. Owners can preview and save a default design, logo and stamp with signature. The editor supports per-invoice overrides and payment QR codes for eligible bank transfers. The mail worker attaches the selected revision. The invoice detail shows the email history and flags later edits. [Linked credits](architecture.md#credit-notes-and-cancellations) preserve the original document. Operators can check SMTP without sending mail and [record a verified permanent bounce](self-hosting.md#record-a-returned-message). Before public launch, verify the production sender and inbox delivery, arrange monitoring of bounces and abuse reports, and review tax treatment and accounting imports on the target system.

**Verify** that concurrent requests cannot issue the same draft twice. An authorized agent can issue and send autonomously. A failed delivery can be retried with the original invoice number and revision even after a later correction. Changing the supplier, logo, stamp or template leaves the issued revision intact. Generated PDFs never enter object storage.

### Planned bulk corrections to supplier details

Today, users can correct issued invoices one at a time. Saving supplier settings must continue to leave existing documents untouched. Add a separate action under **Fakturační profil → Fakturační údaje** so the owner can choose the fields to update and the earliest issue date, inclusive, for the current business.

Show a preview with counts by document type, the changes on each invoice and the reasons for any exclusions. Skip unchanged invoices, credit notes and originals locked by a credit. On explicit confirmation, check for intervening edits and apply only the approved changes to the selected invoices. Use the existing revision history to preserve invoice numbers and access to earlier PDFs. Do not send corrected invoices automatically.

### Recurring invoices

Owners and clerks can [schedule automatic issuance](architecture.md#recurring-invoices), view a forecast and check the history of each template. Accountants have read access. Email delivery remains a separate manual action.

**Verify** the first issue today, future schedules after a worker restart, the return to the 31st after February, pause and resume without catch-up, and isolation of a blocked template. A correction or template deletion must leave each original issuance traceable.

## 6. Payments and receivables

The invoice detail supports manual full and partial payments, refunds and reversals. The list shows outstanding balances and filters paid, unpaid and overdue invoices. The [dashboard](architecture.md#dashboard) shows remaining balances, invoicing and receipts over time, customer rankings and shortcuts for follow-up. Owners and clerks can send a reminder for the outstanding amount of an overdue invoice and review its history. [Test transactions](architecture.md#test-transactions) support automatic matching and manual discrepancy review by the profile owner. Live bank email ingestion and automatic reminders are deferred.

**Verify** that an intervening payment cancels a queued reminder and partial payments reduce the requested amount. For bank matching, test exact matches, duplicates, partial payments and overpayments. A mismatch must stay visible for review without marking the invoice paid. Users who can see invoice status but lack bank access must receive no bank transaction details.

### Bank settings to evaluate

For live matching, consider a setup guide, an independent switch and the date of the last successful match for each bank account. Keep outgoing payments and automatic handling of small rounding differences separate from exact incoming matches. Evaluate who may see a balance on the dashboard before adding it. Cash registers and automatic account selection by invoice currency can wait for cash tracking and foreign currency support.

### Planned notification center

Add **Upozornění** with a bell, an unread count per user and business, and filters for all alerts, unmatched payments, reminders and other events. Use the announcements in Hodnocení rizik as a reference for recording when each user opens an item and updating the unread count.

Start with unmatched test payments. **Vyřešit** should open the existing payment review. Reading an alert must leave the payment unresolved until the owner matches or dismisses it. Other useful events include invoices still unpaid after a reminder, failed email delivery and blocked recurring invoices.

Let each user opt into a morning email summary by event type for each business. Keep these internal alerts separate from payment reminders sent to customers. Avoid duplicates and recheck access before displaying or emailing an alert. Test with local email before enabling production delivery.

## 7. Exports and standalone deployment

[Accounting exports](accounting-exports.md) cover issued invoices by period in CSV, PDF and standalone ISDOC 6.0.2. Verify a sample import into the accountant’s issued-invoice register before adding a vendor-specific integration. [Standalone deployment](self-hosting.md) includes Compose, migrations, backup and recovery.

**Verify** a clean installation and restore from backups of PostgreSQL and uploaded assets. Issue, send, reconcile and export an invoice on the restored installation without relying on cinkbot.cz.
