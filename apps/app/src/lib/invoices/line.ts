import { calculateLineTotals, invoiceLine, type InvoiceLine } from "@cinkbot/core/invoice";

export function emptyLine(
  vat: boolean,
  unit: string,
  id: string = crypto.randomUUID()
): InvoiceLine {
  return {
    id,
    sourceId: null,
    sourceVersion: null,
    name: "",
    description: "",
    quantity: "1",
    unit,
    priceHalere: 0,
    vatRate: vat ? 21 : 0,
  };
}

export function isBlankLine(item: InvoiceLine, defaultUnit: string) {
  return (
    !item.sourceId &&
    !item.name.trim() &&
    !item.description.trim() &&
    item.quantity.trim() === "1" &&
    (!item.unit.trim() || item.unit.trim() === defaultUnit) &&
    item.priceHalere === 0 &&
    (item.vatRate === 0 || item.vatRate === 21)
  );
}

export function checkLine(item: InvoiceLine, requireName: boolean, historical: boolean) {
  const name = requireName && !item.name.trim();
  const quantity =
    !invoiceLine.shape.quantity.safeParse(item.quantity).success || !/[1-9]/.test(item.quantity);
  const price =
    (!historical && item.priceHalere < 0) ||
    !invoiceLine.shape.priceHalere.safeParse(item.priceHalere).success;
  const rate = !invoiceLine.shape.vatRate.safeParse(item.vatRate).success;

  let net: number | null = null;
  if (!quantity && !price && !rate) {
    try {
      net = calculateLineTotals(item).netHalere;
    } catch {
      // The product can exceed the exact monetary range even with valid inputs.
    }
  }
  const message = name
    ? "Doplňte popis položky."
    : quantity
      ? "Zadejte kladný počet s nejvýše třemi desetinnými místy."
      : price
        ? historical
          ? "Zadejte cenu v Kč, například 700,50 nebo −0,44."
          : "Zadejte nezápornou cenu v Kč, například 700,50."
        : rate
          ? "Zkontrolujte sazbu DPH."
          : net === null
            ? "Částka je příliš vysoká. Zkontrolujte počet a cenu."
            : "";
  return {
    historical,
    name,
    quantity,
    price: price || (!quantity && !rate && net === null),
    rate,
    net,
    message,
  };
}

// One template for the column headings and rows. Narrow editors show labels per row.
export function lineColumns(vat: boolean) {
  return vat
    ? "@2xl/lines:grid-cols-[minmax(0,1fr)_4.5rem_4.75rem_7rem_5.25rem_6rem_2.25rem]"
    : "@2xl/lines:grid-cols-[minmax(0,1fr)_5rem_5.25rem_7.5rem_7rem_2.25rem]";
}
