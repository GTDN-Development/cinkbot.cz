# Accounting exports

Open **Faktury → Exportovat** in the supplier’s profile. The dialog starts with the current month, search and payment filter. For a full monthly handoff, clear the search and select **Všechny vystavené**. Check the count and gross amount across all pages before downloading.

## What goes into a period

Both dates are inclusive. **Vystavení** uses the issue date. **DUZP** uses the tax date shown on the invoice and falls back to the issue date when absent. An invoice issued on 2 April with a tax date of 31 March belongs to April by issue date and March by DUZP.

Each issued invoice appears once at its latest revision. The parties, items, payment instructions and amounts come from that revision. Drafts, previous versions and internal payment notes stay out. Exporting leaves invoices editable. If you send a correction later, identify the invoice number and replacement version for the accountant.

PDF and ISDOC retain the full issued amount. Payment filters and CSV balances reflect payments recorded **at export time**, including payments after the period ended. For example, an invoice for CZK 1,000 with a later payment of CZK 250 still shows CZK 1,000 in ISDOC. The CSV shows CZK 250 paid and CZK 750 outstanding.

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

Before exporting invoices, check the accepted file formats and whether the destination filters by issue date or taxable supply date.

Check that the destination accepts standalone ISDOC files for **issued invoices**. A reader for received invoices, a vendor-specific XML format or a PDF with embedded data may use a different import path. Cinkbot exports separate PDF and ISDOC files. Import each invoice once.

Direct vendor imports remain unverified. In a test company, import a sample into **issued invoices**. Check the supplier and customer, number, dates, VAT breakdown, gross amount, bank account and variable symbol. Repeat the import and try a correction to establish how the program handles duplicates and revisions.

## Checking the XML

Download the [ISDOC 6.0.2 invoice schema](https://isdoc.cz/6.0.2/xsd/isdoc-invoice-6.0.2.xsd) and run `xmllint --noout --schema isdoc-invoice-6.0.2.xsd invoice.isdoc`. The [standard](https://isdoc.cz/6.0.2/) also includes [Schematron assertions](https://isdoc.cz/6.0.2/sch/isdoc-6.0.2.sch). Sample checks used the original XSD and a temporary copy of the XPath expressions with two syntax repairs at lines 222 and 238. Replace `satisfied` with `satisfies` and remove the unmatched closing parenthesis in `isdoc:Quantity) satisfies`.
