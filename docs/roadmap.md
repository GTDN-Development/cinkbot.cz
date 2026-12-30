# Implementation roadmap

The app supports shared drafts, scheduled and manual issuance, revision history, on-demand PDF generation, linked credit notes and cancellations, invoice email, manual payments and refunds, overdue reminders and a profile dashboard. Build each feature through the [shared operations](architecture.md#one-operation-per-business-action). Use Vitest for business rules and integration tests against PostgreSQL, and Playwright for phone and desktop workflows.

## Settings and accounting

The current release includes the following workflows for each billing profile.

1. **Fakturace a číslování** can continue an existing series. Paste the last number and check the prefix, separator, sequence width, variable symbol and next year's preview. For example, `FB20260042` suggests `FB20260043` and `FB20270001` for the new year.
2. **Email templates** have separate subjects and bodies for invoices and reminders. The preview shows the sender, reply address and sample values. The amount on a reminder uses the outstanding balance. Template changes leave queued messages alone.
3. **Tým a přístupy** explains the selected role and access to earlier documents and notes. See [invoice locks and internal notes](#invoice-locks-and-internal-notes) and [bulk corrections](#bulk-corrections-to-supplier-details).
4. **Invoice defaults** include payment by bank transfer or cash, a unit for new manual lines and optional text above the items. Users can override them on the invoice. Catalog units and saved documents keep their own values.
5. **Daně a účetnictví** stores an optional accounting method, applicable flat-tax band and preferred export format. An owner who selects a band can see [dated monthly amounts and their source](accounting-exports.md#flat-tax-reference-amounts). VAT details remain in the supplier profile. The [accounting handoff](#accounting-handoff) compares completed periods.
6. The [notification center](#notification-center) tracks unread alerts and optional morning digests for each team member.

**Later**, consider showing two-factor authentication status and adding a separate read-only role if users need access without accountant permissions. Per-section permissions, individual tax and insurance calculations, regime recommendations, personal deductions, tax credits and tax returns remain outside this release.

## 1. Accounts and businesses

The SvelteKit app includes Better Auth sign-in, organizations, invitation links and roles. The shared core and database packages provide the business profile operation and PostgreSQL migrations. See [local setup](development.md#local-development). Users can edit their own display name and private photo and change their password independently of the selected business. Email verification and password recovery use one-time codes. Invitations go to the requested mailbox and require a verified address. Before public launch, test account emails with the production sender.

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

Issuance assigns a number per profile and year. The editor saves corrections as revisions under the same number. The invoice list has a separate reviewed action to repair numbers and variable symbols. The contact page can refresh selected customer fields on issued invoices by date. Both batch actions are available over MCP. History shows field changes and links to previous PDFs. Gotenberg renders versioned templates on demand. Owners can preview and save a default design, logo and stamp with signature. The editor supports per-invoice overrides and payment QR codes for eligible bank transfers. The mail worker attaches the selected revision. The invoice detail shows the email history and flags later edits. [Linked credits](architecture.md#credit-notes-and-cancellations) preserve the original document. Operators can check SMTP without sending mail and [record a verified permanent bounce](self-hosting.md#record-a-returned-message). Before public launch, verify the production sender and inbox delivery, arrange monitoring of bounces and abuse reports, and review tax treatment and accounting imports on the target system.

**Verify** that concurrent requests cannot issue the same draft twice. An authorized agent can issue and send autonomously. A failed delivery can be retried with the original invoice number and revision even after a later correction. Changing the supplier, logo, stamp or template leaves the issued revision intact. Generated PDFs never enter object storage.

### Invoice locks and internal notes

Owners and accountants can lock and unlock issued documents. The list and detail show the lock, and the history records who acted and when. A lock blocks edits in the web app, API and agent tools. Payments, refunds, exports and internal notes remain available. Unlocking preserves the permanent protection of credit notes and their linked originals.

Owners, clerks and accountants can add **Interní poznámky** to the invoice and edit their own entries. Each entry shows its author and time. These notes stay out of customer emails, PDFs and accounting exports. Neither a note nor a lock changes the invoice number or revision.

**Verify** that an accountant can lock an invoice while a clerk has the editor open. Reject the stale save, allow a payment and a note, then check the PDF, email and export for leaked text. A clerk cannot unlock the invoice. An accountant cannot edit invoice amounts or change the business’s tax settings.

### Bulk corrections to supplier details

On an issued invoice, **Dodavatel → Opravit údaje dodavatele** opens the supplier details saved on that invoice. In **Fakturační profil → Hromadná oprava faktur**, owners can apply nonempty profile fields from an inclusive issue date. **Další možnosti** offers individual fields, historical values, an end date, invoice number and tag. Review and confirm up to 50 invoices per page. The preview explains exclusions, including unchanged invoices, locked documents, credit notes, credited originals and invalid changes.

**Verify** that an intervening edit or lock rejects the entire selected batch. Each correction keeps the invoice number and earlier PDFs. The application sends no automatic email.

### Recurring invoices

Owners and clerks can [schedule automatic issuance](architecture.md#recurring-invoices), view a forecast and check the history of each template. Accountants have read access. Optional PDF delivery uses the customer’s current email at the scheduled Prague time.

**Verify** the first issue today, future schedules after a worker restart, the return to the 31st after February, pause and resume without catch-up, and isolation of a blocked template. A correction or template deletion must leave each original issuance traceable.

## 6. Payments and receivables

The invoice detail supports manual full and partial payments, refunds and reversals. The list shows outstanding balances and filters paid, unpaid and overdue invoices. The [dashboard](architecture.md#dashboard) shows remaining balances, invoicing and receipts over time, customer rankings and shortcuts for follow-up. Owners and clerks can send a reminder for the outstanding amount of an overdue invoice and review its history. [Test transactions](architecture.md#test-transactions) support automatic matching and manual discrepancy review by the profile owner. Live bank email ingestion and automatic reminders are deferred.

**Verify** that an intervening payment cancels a queued reminder and partial payments reduce the requested amount. For bank matching, test exact matches, duplicates, partial payments and overpayments. A mismatch must stay visible for review without marking the invoice paid. Users who can see invoice status but lack bank access must receive no bank transaction details.

### Bank settings to evaluate

For live matching, consider a setup guide, an independent switch and the date of the last successful match for each bank account. Keep outgoing payments and automatic handling of small rounding differences separate from exact incoming matches. Evaluate who may see a balance on the dashboard before adding it. Cash registers and automatic account selection by invoice currency can wait for cash tracking and foreign currency support.

### Notification center

**Upozornění** has an unread count for each user and business. It shows outstanding invoices after a reminder, delivery problems and blocked recurring invoices. When test transactions are enabled, only the owner can see unmatched payments. **Vyřešit** opens the payment review. Opening an alert leaves the underlying payment unresolved.

Each member can opt into a morning email summary by event type for each business. The worker rechecks membership and unread events before delivery. The digest contains counts and a link to the business.

**Verify** duplicate prevention, access after a role change, payment resolution, and delivery to a local test mailbox. Configure the worker's public app URL and test real inbox delivery before production use.

## 7. Exports and standalone deployment

[Accounting exports](accounting-exports.md) cover issued invoices by period in CSV, PDF and standalone ISDOC 6.0.2. Verify a sample import into the accountant’s issued-invoice register before adding a vendor-specific integration. [Standalone deployment](self-hosting.md) includes Compose, migrations, backup and recovery.

**Verify** a clean installation and restore from backups of PostgreSQL and uploaded assets. Issue, send, reconcile and export an invoice on the restored installation without relying on cinkbot.cz.

### Accounting handoff

On a filtered list, **Všechny faktury za minulý měsíc** selects all issued documents for the previous month without changing the invoice list filters. The preview shows the period, date basis, count and total. It compares document IDs and revisions with the last successful full export for the same business, period and date basis. It flags new and revised documents as well as invoices whose dates moved outside the period.

**Verify** that a preview, a filtered download or a failed export leaves the comparison unchanged. Exporting must never lock documents automatically. Test a regular invoice and its credit together in the accountant’s software before adding program-specific options.
