import {
  exportInvoices,
  previewInvoice,
  previewInvoiceCorrection,
  readInvoice,
} from "@cinkbot/core";
import { downloadInvoices } from "#lib/server/invoice-export.ts";
import { renderInvoicePdf } from "#lib/server/invoice-pdf.ts";
import { json } from "@sveltejs/kit";
import { withBearer } from "../../../../lib/server/oauth.ts";
import { openApi, resolveRequest } from "../../../../lib/server/rest.ts";
import { failure, useTool } from "../../../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

const handle: RequestHandler = ({ request, url, params }) => {
  if (request.method === "GET" && params.path === "openapi.json") return json(openApi());
  return withBearer(request, "rest", async (actor) => {
    try {
      const { operation, input } = await resolveRequest(
        request,
        url,
        params.path,
        actor.oauth.organizationId
      );
      if (operation === exportInvoices && url.search) {
        return downloadInvoices(actor, input, url.searchParams, request.signal);
      }
      const result = await useTool(actor, operation.name, input);
      // Content negotiation only changes the representation of an authorized read.
      if (request.headers.get("accept")?.split(",")[0]?.trim() === "application/pdf") {
        if (operation === readInvoice) {
          const { invoice, latestVersion } = readInvoice.output.parse(result);
          return await renderInvoicePdf(
            {
              invoice,
              totals: invoice.totals,
              number: invoice.number,
              symbol: invoice.variableSymbol,
              historicalVersion: invoice.version !== latestVersion ? invoice.version : undefined,
            },
            true
          );
        }
        if (operation === previewInvoice || operation === previewInvoiceCorrection) {
          const preview = operation.output.parse(result);
          return await renderInvoicePdf({
            ...preview,
            number: preview.number ?? null,
            symbol: preview.symbol ?? null,
            preview: true,
          });
        }
      }
      return json(result, {
        headers: { "cache-control": "private, no-store" },
        status: request.method === "POST" && operation.kind === "write" ? 201 : 200,
      });
    } catch (cause) {
      const { status, error } = failure(cause);
      return json({ error }, { status });
    }
  });
};
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
