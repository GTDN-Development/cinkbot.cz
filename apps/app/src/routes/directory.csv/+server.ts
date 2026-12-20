import { error } from "@sveltejs/kit";
import { z } from "zod";
import { execute, listCatalogItems, listCustomers, OperationError } from "@cinkbot/core";
import { directoryQuery, type CatalogItem, type Customer } from "@cinkbot/core/directory";
import { identity, services } from "../../lib/server/services.ts";
import type { RequestHandler } from "./$types";

const parameters = z.strictObject({
  business: directoryQuery.shape.organizationId,
  view: z.enum(["customers", "catalog"]),
  search: directoryQuery.shape.search,
  archived: z.enum(["true", "false"]).default("false"),
  format: z.enum(["csv", "excel"]).default("csv"),
});

function cell(value: string) {
  // CSV quotes alone do not stop spreadsheet applications from interpreting formulas.
  const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value);
  return '"' + (formula ? "'" : "") + value.replaceAll('"', '""') + '"';
}

function fields(item: Customer | CatalogItem, excel: boolean) {
  if ("priceHalere" in item) {
    const whole = Math.floor(item.priceHalere / 100);
    const fraction = String(item.priceHalere % 100).padStart(2, "0");
    return [item.name, item.description, item.unit, whole + (excel ? "," : ".") + fraction];
  }
  return [
    item.name,
    item.ico,
    item.dic,
    item.street,
    item.postalCode,
    item.city,
    item.email,
    item.phone,
  ];
}

export const GET: RequestHandler = async ({ request, url }) => {
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const params = parameters.safeParse(Object.fromEntries(url.searchParams));
  if (!params.success) error(400, "Neplatné nastavení exportu.");
  const { business, view, search, archived, format } = params.data;
  const excel = format === "excel";
  const customers = view === "customers";
  const query = { organizationId: business, search, archived: archived === "true", limit: 100 };
  const line = (values: string[]) => values.map(cell).join(excel ? ";" : ",") + "\r\n";
  const header = customers
    ? ["Jméno nebo název", "IČO", "DIČ", "Ulice a číslo", "PSČ", "Obec", "E-mail", "Telefon"]
    : ["Položka", "Popis", "Jednotka", "Cena za jednotku (Kč)"];

  // Finish a consistent, bounded snapshot before sending headers. A slow download
  // must neither keep the database transaction open nor return a partial file.
  const encoder = new TextEncoder();
  const chunks = [encoder.encode((excel ? "\uFEFF" : "") + line(header))];
  let bytes = chunks[0].byteLength;
  const started = performance.now();
  try {
    await services().db.transaction(
      async (tx) => {
        let offset = 0;
        while (true) {
          request.signal.throwIfAborted();
          const input = { ...query, offset };
          const page = customers
            ? await execute(tx, current.actor, listCustomers, input)
            : await execute(tx, current.actor, listCatalogItems, input);
          const chunk = encoder.encode(page.items.map((row) => line(fields(row, excel))).join(""));
          bytes += chunk.byteLength;
          if (bytes > 16 * 1024 * 1024)
            error(413, "Export je příliš velký. Zúžte výběr pomocí hledání.");
          chunks.push(chunk);
          offset += page.items.length;
          if (offset >= page.total) break;
          if (performance.now() - started > 10000) {
            error(503, "Export trvá příliš dlouho. Zúžte výběr pomocí hledání.");
          }
        }
      },
      { isolationLevel: "repeatable read" }
    );
  } catch (cause) {
    if (cause instanceof OperationError && cause.code === "access_denied") {
      error(403, "Tento profil není dostupný.");
    }
    throw cause;
  }

  const name = "cinkbot-" + (customers ? "kontakty" : "cenik") + (query.archived ? "-archiv" : "");
  return new Response(new Blob(chunks), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="' + name + '.csv"',
    },
  });
};
