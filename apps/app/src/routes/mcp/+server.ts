import { createMcpHandler, McpServer, type Tool } from "@modelcontextprotocol/server";
import { OperationError, type OAuthActor, type Permission } from "@cinkbot/core";
import { importReads, missingImportReads } from "../../lib/import-access.ts";
import { withBearer } from "../../lib/server/oauth.ts";
import { failure, listTools, useTool } from "../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

function transport(actor: OAuthActor, permissions: readonly Permission[]) {
  const missing = missingImportReads(permissions);
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "cinkbot", version: "0.1.0" },
        {
          capabilities: { tools: {} },
          instructions:
            "Calls use the invoicing profile chosen at authorization. Omit organizationId only at the top level. " +
            "Keep nested organizationId fields in the invoice returned by prepare_invoice, including supplier and customer. " +
            "Use only the tools listed for this connection. Amounts in haléře are integers (100 = 1 CZK). " +
            "For historical invoices use preview_invoice_import when available, then import_invoice. " +
            "Use previews before saving templates, issuing credits or changing historical invoices. " +
            "Previews reserve nothing. On a conflict, read the current record and review the new preview before retrying." +
            (missing.length
              ? " For import verification, ask the user to enable needed reads in Nastavení → Moje propojení. " +
                "Refresh tools/list after changes. If a scope was never granted, reauthorize the same profile. " +
                "Missing permissions include " +
                missing.map((scope) => scope + " (" + importReads[scope].tools + ")").join(", ") +
                "."
              : ""),
        }
      );
      server.server.setRequestHandler("tools/list", async () => {
        const tools = listTools("mcp", actor.oauth.organizationId, permissions);
        // Diagnose disappearing capabilities without logging tokens, identifiers or documents.
        console.info(
          "MCP tools/list",
          JSON.stringify({ count: tools.length, missingImportReads: missing })
        );
        return {
          tools: tools.map((item): Tool => ({
            name: item.name,
            description: item.description,
            inputSchema: item.inputSchema as Tool["inputSchema"],
            outputSchema: item.outputSchema as Tool["outputSchema"],
            annotations: {
              readOnlyHint: item.readOnly,
              destructiveHint: item.destructive,
              idempotentHint: item.readOnly,
              openWorldHint: item.openWorld,
            },
          })),
        };
      });
      server.server.setRequestHandler("tools/call", async ({ params }) => {
        try {
          const args = params.arguments ?? {};
          const { organizationId } = actor.oauth;
          if ("organizationId" in args && args.organizationId !== organizationId)
            throw new OperationError("access_denied");
          const result = await useTool(actor, params.name, { ...args, organizationId });
          return {
            structuredContent: result,
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
          };
        } catch (cause) {
          const { error } = failure(cause);
          return {
            isError: true,
            structuredContent: { error },
            content: [{ type: "text" as const, text: error.message }],
          };
        }
      });
      return server;
    },
    { legacy: "stateless" }
  );
}

const handle: RequestHandler = async ({ request }) =>
  withBearer(request, "mcp", (actor, permissions) => transport(actor, permissions).fetch(request));
export const POST = handle;
export const GET = handle;
export const DELETE = handle;
