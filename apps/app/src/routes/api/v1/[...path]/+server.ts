import { exportInvoices, readInvoice } from "@cinkbot/core";
import { downloadInvoices } from "#lib/server/invoice-export.ts";
import { renderSavedPdf, renderPreviewPdf } from "#lib/server/invoice-pdf.ts";
import { json } from "@sveltejs/kit";
import { withBearer } from "#lib/server/oauth.ts";
import { isInvoicePreview, openApi, prefersPdf, resolveRequest } from "#lib/server/rest.ts";
import { failure, useTool } from "#lib/server/tools.ts";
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
      if (prefersPdf(request.headers.get("accept"))) {
        if (operation === readInvoice) {
          return await renderSavedPdf(readInvoice.output.parse(result), request.signal, true);
        }
        if (isInvoicePreview(operation)) {
          return await renderPreviewPdf(operation.output.parse(result), request.signal);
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
