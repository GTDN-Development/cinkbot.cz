import { createHash } from "node:crypto";
import {
  calculateLineTotals,
  czechIban,
  invoiceBankAccount,
  invoiceIssues,
  totalsByVatRate,
  type DraftTotals,
  type Invoice,
  type InvoiceLine,
} from "@cinkbot/core/invoice";

export class InvoiceIsdocError extends Error {}

// In XML 1.0 these characters cannot be represented, even as character references.
function xml(value: string) {
  if (/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value))
    throw new InvoiceIsdocError("The invoice contains a character not supported by XML 1.0.");
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\t", "&#9;");
}

// Custom UUIDv8. A revision must be recognizable across repeated downloads,
// even if the same invoice number also exists in another profile.
function revisionUuid(invoice: Invoice) {
  const name = JSON.stringify([
    "cinkbot/isdoc",
    invoice.organizationId,
    invoice.id,
    invoice.version,
  ]);
  const bytes = createHash("sha256").update(name).digest();
  bytes[6] = 0x80 | (bytes[6] & 0x0f);
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  return [
    bytes.subarray(0, 4),
    bytes.subarray(4, 6),
    bytes.subarray(6, 8),
    bytes.subarray(8, 10),
    bytes.subarray(10, 16),
  ]
    .map((part) => part.toString("hex"))
    .join("-");
}

function decimal(amount: number | bigint, places = 2) {
  const digits = String(amount).padStart(places + 1, "0");
  return digits.slice(0, -places) + "." + digits.slice(-places);
}

type Party = NonNullable<Invoice["customer"]>["fields"];

function party(fields: Party, registry = "") {
  // PostalAddress and PartyIdentification are mandatory. Their string fields
  // can be empty, e.g. for an individual without a registration number.
  const parts = /^(.+?)\s+(\d+(?:\/\d+)?[a-zA-Z]?)$/.exec(fields.street);
  const hasAddress = fields.street || fields.city || fields.postalCode;
  const contact = [
    fields.phone && "<Telephone>" + xml(fields.phone) + "</Telephone>",
    fields.email && "<ElectronicMail>" + xml(fields.email) + "</ElectronicMail>",
  ].join("");
  return `<Party>
    <PartyIdentification><ID>${xml(fields.ico)}</ID></PartyIdentification>
    <PartyName><Name>${xml(fields.name)}</Name></PartyName>
    <PostalAddress>
      <StreetName>${xml(parts?.[1] ?? fields.street)}</StreetName>
      <BuildingNumber>${xml(parts?.[2] ?? "")}</BuildingNumber>
      <CityName>${xml(fields.city)}</CityName>
      <PostalZone>${xml(fields.postalCode)}</PostalZone>
      <Country>${hasAddress ? "<IdentificationCode>CZ</IdentificationCode><Name>Česká republika</Name>" : "<IdentificationCode/><Name/>"}</Country>
    </PostalAddress>
    ${fields.dic && `<PartyTaxScheme><CompanyID>${xml(fields.dic)}</CompanyID><TaxScheme>VAT</TaxScheme></PartyTaxScheme>`}
    ${registry && `<RegisterIdentification><Preformatted>${xml(registry)}</Preformatted></RegisterIdentification>`}
    ${contact && `<Contact>${contact}</Contact>`}
  </Party>`;
}

function line(item: InvoiceLine, vat: boolean) {
  const amounts = calculateLineTotals(item);
  // Unit prices retain four decimal places including VAT. The rounded line
  // amounts and VAT summary use exactly the same rules as the issued invoice.
  const inclusive = BigInt(item.priceHalere) * BigInt(100 + item.vatRate);
  const unit = item.unit && ` unitCode="${xml(item.unit)}"`;
  return `<InvoiceLine>
    <ID>${xml(item.id)}</ID>
    <InvoicedQuantity${unit}>${xml(item.quantity.replace(",", "."))}</InvoicedQuantity>
    <LineExtensionAmount>${decimal(amounts.netHalere)}</LineExtensionAmount>
    <LineExtensionAmountTaxInclusive>${decimal(amounts.grossHalere)}</LineExtensionAmountTaxInclusive>
    <LineExtensionTaxAmount>${decimal(amounts.vatHalere)}</LineExtensionTaxAmount>
    <UnitPrice>${decimal(item.priceHalere)}</UnitPrice>
    <UnitPriceTaxInclusive>${decimal(inclusive, 4)}</UnitPriceTaxInclusive>
    <ClassifiedTaxCategory>
      <Percent>${item.vatRate}</Percent>
      <VATCalculationMethod>0</VATCalculationMethod>
      <VATApplicable>${vat}</VATApplicable>
    </ClassifiedTaxCategory>
    ${item.description && `<Note>${xml(item.description)}</Note>`}
    <Item><Description>${xml(item.name)}</Description></Item>
  </InvoiceLine>`;
}

function taxGroup(group: DraftTotals & { rate: number }, vat: boolean) {
  const net = decimal(group.netHalere);
  const tax = decimal(group.vatHalere);
  const gross = decimal(group.grossHalere);
  return `<TaxSubTotal>
    <TaxableAmount>${net}</TaxableAmount>
    <TaxAmount>${tax}</TaxAmount>
    <TaxInclusiveAmount>${gross}</TaxInclusiveAmount>
    <AlreadyClaimedTaxableAmount>0.00</AlreadyClaimedTaxableAmount>
    <AlreadyClaimedTaxAmount>0.00</AlreadyClaimedTaxAmount>
    <AlreadyClaimedTaxInclusiveAmount>0.00</AlreadyClaimedTaxInclusiveAmount>
    <DifferenceTaxableAmount>${net}</DifferenceTaxableAmount>
    <DifferenceTaxAmount>${tax}</DifferenceTaxAmount>
    <DifferenceTaxInclusiveAmount>${gross}</DifferenceTaxInclusiveAmount>
    <TaxCategory>
      <Percent>${group.rate}</Percent>
      <VATApplicable>${vat}</VATApplicable>
    </TaxCategory>
  </TaxSubTotal>`;
}

function paymentDetails(invoice: Invoice) {
  // Cash details require a receipt number and date that Cinkbot does not issue.
  if (invoice.paymentMethod === "cash") return "";
  const account = invoiceBankAccount(invoice);
  const [id, code] = account.split("/");
  if (!id || !code) throw new InvoiceIsdocError("Missing domestic payment details.");
  const symbol = invoice.variableSymbol;
  // Required string fields with unavailable bank metadata stay empty.
  return `<Details>
        <PaymentDueDate>${xml(invoice.dueDate)}</PaymentDueDate>
        <ID>${xml(id)}</ID>
        <BankCode>${xml(code)}</BankCode>
        <Name/>
        <IBAN>${czechIban(account) ?? ""}</IBAN>
        <BIC/>
        ${symbol ? `<VariableSymbol>${xml(symbol)}</VariableSymbol>` : ""}
      </Details>`;
}

// ISDOC 6.0.2 (https://isdoc.cz/6.0.2/). Export the issued snapshot, including
// the original amount due. Later settlements are not advances on that invoice.
export function invoiceIsdoc(invoice: Invoice): string {
  if (
    invoice.status !== "issued" ||
    !invoice.number ||
    !invoice.customer ||
    invoiceIssues(invoice).length
  )
    throw new InvoiceIsdocError("An issued invoice with complete billing details is required.");
  const supplier = invoice.supplier.fields;
  const vat = supplier.vatStatus === "payer";
  const groups = totalsByVatRate(invoice.items);
  const totals = invoice.totals;
  if (
    groups.some((group) => !vat && group.rate !== 0) ||
    groups.reduce((sum, group) => sum + group.netHalere, 0) !== totals.netHalere ||
    groups.reduce((sum, group) => sum + group.vatHalere, 0) !== totals.vatHalere ||
    totals.netHalere + totals.vatHalere !== totals.grossHalere
  )
    throw new InvoiceIsdocError("The issued totals do not match the invoice lines.");
  const net = decimal(totals.netHalere);
  const gross = decimal(totals.grossHalere);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.2">
  <DocumentType>1</DocumentType>
  <ID>${xml(invoice.number)}</ID>
  <UUID>${revisionUuid(invoice)}</UUID>
  <IssuingSystem>Cinkbot</IssuingSystem>
  <IssueDate>${xml(invoice.issueDate)}</IssueDate>
  ${vat ? `<TaxPointDate>${xml(invoice.taxDate)}</TaxPointDate>` : ""}
  <VATApplicable>${vat}</VATApplicable>
  <ElectronicPossibilityAgreementReference/>
  ${invoice.note && `<Note>${xml(invoice.note)}</Note>`}
  <LocalCurrencyCode>CZK</LocalCurrencyCode>
  <CurrRate>1</CurrRate>
  <RefCurrRate>1</RefCurrRate>
  <AccountingSupplierParty>${party(supplier, supplier.registry)}</AccountingSupplierParty>
  <AccountingCustomerParty>${party(invoice.customer.fields)}</AccountingCustomerParty>
  ${invoice.orderNumber && `<OrderReferences><OrderReference><SalesOrderID>${xml(invoice.orderNumber)}</SalesOrderID></OrderReference></OrderReferences>`}
  <InvoiceLines>
    ${invoice.items.map((item) => line(item, vat)).join("\n    ")}
  </InvoiceLines>
  <TaxTotal>
    ${groups.map((group) => taxGroup(group, vat)).join("\n    ")}
    <TaxAmount>${decimal(totals.vatHalere)}</TaxAmount>
  </TaxTotal>
  <LegalMonetaryTotal>
    <TaxExclusiveAmount>${net}</TaxExclusiveAmount>
    <TaxInclusiveAmount>${gross}</TaxInclusiveAmount>
    <AlreadyClaimedTaxExclusiveAmount>0.00</AlreadyClaimedTaxExclusiveAmount>
    <AlreadyClaimedTaxInclusiveAmount>0.00</AlreadyClaimedTaxInclusiveAmount>
    <DifferenceTaxExclusiveAmount>${net}</DifferenceTaxExclusiveAmount>
    <DifferenceTaxInclusiveAmount>${gross}</DifferenceTaxInclusiveAmount>
    <PaidDepositsAmount>0.00</PaidDepositsAmount>
    <PayableAmount>${gross}</PayableAmount>
  </LegalMonetaryTotal>
  <PaymentMeans>
    <Payment>
      <PaidAmount>${gross}</PaidAmount>
      <PaymentMeansCode>${invoice.paymentMethod === "bank" ? 42 : 10}</PaymentMeansCode>
      ${paymentDetails(invoice)}
    </Payment>
  </PaymentMeans>
</Invoice>
`;
}
