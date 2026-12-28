# Accounting exports

Open **Faktury → Exportovat** in the supplier’s profile. The dialog starts with the current month, search and payment filter. Choose **Podklady za minulý měsíc** for the whole previous month. This clears the search and selects **Všechny vystavené** inside the dialog. The invoice list keeps its filters. Owners can set the initial format in **Nastavení → Daně a účetnictví**. Check the count and gross amount across all pages before downloading.

To export individual invoices instead, check the rows on one page and choose **Hromadné akce → Exportovat výběr**. Review the numbers, recipients and amounts, then choose a format. Drafts are excluded. The file name contains `-vyber-`. If a selected invoice has been revised, refresh the list and review the selection again.

## Flat-tax reference amounts

Only the owner can select **Paušální daň** and a band under **Daně a účetnictví**. These preferences stay in the profile. They have no effect on VAT, invoice totals, files, payments or filing. **Paušální výdaje** is a separate choice. Invoices alone cannot establish eligibility, individual balances or savings.

The app shows the standard advance for the current Prague month. At a rate boundary it also labels the next month separately. A published alternative such as the first-band EET OFF total is shown separately. A VAT payer sees a prompt to check eligibility. An unknown month shows a link to the Financial Administration without a guessed amount.

### Updating the rates

1. Compare all three bands with the [Financial Administration tables](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/pausalni-dan/informace-k-institutu-pausalni-dane-pro-rok) and the [regime conditions](https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/pausalni-dan/obecne-informace). Review new announcements as they appear, including mid-year changes. The [July 2026 adjustment](https://financnisprava.gov.cz/cs/financni-sprava/media-a-verejnost/tiskove-zpravy-gfr/tiskove-zpravy-2026/poplatnikum-v-prvnim-pasmu-pausalniho-rezimu-snizeni-zalohy) illustrates why the app cannot infer a person's overpayment.
2. Record the source, inclusive months and whole CZK amounts in [flat-tax.ts](../packages/core/src/flat-tax.ts). Split the period when rates change and avoid overlaps. Advance `flatTaxReviewedOn` only after a manual review. There is no runtime fetch or automatic publication.
3. Update the [boundary tests](../packages/core/tests/flat-tax.test.ts) for the last covered month, the change and the first unknown month. Check the mobile preview, the VAT warning and the source link. Ship rate changes through the normal reviewed release.

`pnpm check` also runs `node packages/core/scripts/check-flat-tax.ts`. It warns after 90 days without review or if any of the current and next two months lacks coverage. The existing weekly verification runs the same check. Warnings leave other releases unblocked.

## Checking for changes

A complete file export sets the comparison point for everyone in the profile. Reopen the same dates with the same date basis and all issued documents to see additions, revisions and documents that moved outside the period. The file format can differ. The comparison tracks document revisions only. A changed payment balance, lock or team note leaves the revision unchanged.

The server records the comparison when it has built the entire file and rechecked the selection. It cannot confirm that the browser saved it or that the accountant imported it. Previewing a period, requesting JSON, using search, a tag, a payment filter or an explicit selection, or failing to generate the file leaves the previous comparison in place. Exporting never locks a document.

## What goes into a period

Both dates are inclusive. **Vystavení** uses the issue date. **DUZP** uses the tax date shown on the invoice and falls back to the issue date when absent. An invoice issued on 2 April with a tax date of 31 March belongs to April by issue date and March by DUZP.

Each issued document appears once at its latest revision. The parties, items, payment instructions and amounts come from that revision. Drafts, previous versions, internal invoice notes and payment notes stay out. If you revise an invoice after exporting it, identify the invoice number and replacement version for the accountant.

PDF and ISDOC retain the full issued amount. Payment filters and CSV balances reflect payments recorded **at export time**, including payments after the period ended. For example, an invoice for CZK 1,000 with a later payment of CZK 250 still shows CZK 1,000 in ISDOC. The CSV shows CZK 250 paid and CZK 750 outstanding.

## Credit notes and cancellations

**Všechny vystavené** includes credit notes (**Opravný daňový doklad**) and non-VAT cancellations (**Storno faktura**). Each has its own number, issue date and reason. A VAT payer's credit uses the correction date for DUZP. A credit can therefore fall in a different period from its original invoice. Once a credit is issued, both documents keep their issued amounts and cannot be edited.

| Output       | How to read a CZK 200 credit against a CZK 1,000 invoice                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF and CSV  | The original shows CZK 1,000 and the separate credit shows CZK −200. The two documents total CZK 800.                                                                                                                                 |
| CSV balances | **Dobropisováno při exportu** on the original shows CZK 200. This is the cumulative credit at export time. Subtracting it again from the two-document total would count the credit twice.                                             |
| ISDOC        | The original has `DocumentType` 1. The credit has type 2 and a **positive** `PayableAmount` of 200.00. The importer subtracts this amount once, as specified in [ISDOC 6.0.2, page 15](https://isdoc.cz/6.0.2/doc/isdoc.pdf#page=15). |

When credits affect a selection, the CSV adds the document type, original invoice number and revision, reason and cumulative credit. The ISDOC credit references the original number, revision UUID and affected line IDs. Credits contain no payment instructions. If the customer already paid CZK 1,000, the original shows a CZK 200 overpayment until you record the refund. Recording the refund reduces **Uhrazeno při exportu** to CZK 800.

## Downloads

| [API format](architecture.md#accounting-exports) | Contents                                                                                                     | Maximum invoices |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------: |
| `bundle`                                         | **Podklady pro účetní** ZIP with `prehled.csv` for Czech Excel and matching files in `PDF/` and `ISDOC/`     |              100 |
| `pdf`                                            | ZIP with one PDF per invoice                                                                                 |              100 |
| `isdoc`                                          | ZIP with one standalone ISDOC 6.0.2 XML file per invoice                                                     |            1,000 |
| `excel`                                          | UTF-8 CSV with BOM, semicolon separator and decimal comma                                                    |            5,000 |
| `csv`                                            | UTF-8 CSV with [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180) quoting, comma separator and decimal point |            5,000 |

Both CSV variants have one row per invoice, ISO dates and additional columns for each VAT rate present. Import IČO, variable symbols and postal codes as text to preserve leading zeros. Formula-like text gets a leading apostrophe.

Downloads also have a 24 MiB input budget, a 64 MiB file limit and a 90-second preparation timeout. If a batch fails, narrow the period and retry. The server never offers a partial archive.

## Choosing an import path

Check how the destination handles credits. Cinkbot exports a positive amount with ISDOC document type 2. Verify that the program subtracts it once and links the credit to the original invoice.

Some importers use a separate register for credits. Check the destination program’s support for standalone ISDOC before uploading a batch.

Check that the destination accepts standalone ISDOC files for **issued invoices**. A reader for received invoices, a vendor-specific XML format or a PDF with embedded data may use a different import path. Cinkbot exports separate PDF and ISDOC files. Import each invoice once.

Direct vendor imports remain unverified. In a test company, import a sample into **issued invoices**. Check the supplier and customer, number, dates, VAT breakdown, gross amount, bank account and variable symbol. Import a matching credit and verify the link and the decrease in the balance. Repeat the import and try a correction to establish how the program handles duplicates and revisions.

## Checking the XML

To check a single file, download the [ISDOC 6.0.2 invoice schema](https://isdoc.cz/6.0.2/xsd/isdoc-invoice-6.0.2.xsd) and run `xmllint --nonet --noout --schema isdoc-invoice-6.0.2.xsd invoice.isdoc`.

For a reproducible check of the exporter, run `uv run packages/documents/scripts/validate-isdoc.py` from the repository root with Node 24, workspace dependencies and `xmllint` installed. Alternatively, run the script with Python 3.9+ and `elementpath==4.8.0`. It runs the ISDOC tests in one worker and checks four synthetic files, including a partial credit across two VAT rates and a non-VAT cancellation. Only this optional check downloads schemas. The files stay local in a temporary directory.

The script uses the unmodified XSD and evaluates the [Schematron assertions](https://isdoc.cz/6.0.2/sch/isdoc-6.0.2.sch) as XPath 2.0 expressions. It repairs two syntax errors in memory at lines 222 and 238, replacing `satisfied` with `satisfies` and removing the unmatched closing parenthesis in `isdoc:Quantity) satisfies`.
