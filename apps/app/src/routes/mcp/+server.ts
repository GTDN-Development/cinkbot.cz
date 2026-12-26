import { createMcpHandler, McpServer, type Tool } from "@modelcontextprotocol/server";
import { OperationError, type OAuthActor } from "@cinkbot/core";
import { withBearer } from "../../lib/server/oauth.ts";
import { failure, listTools, useTool } from "../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

function transport(actor: OAuthActor) {
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "cinkbot", version: "0.1.0" },
        {
          capabilities: { tools: {} },
          instructions:
            "Calls use the invoicing profile chosen at authorization. Omit organizationId. " +
            "Use only the tools listed for this connection. Amounts in haléře are integers (100 = 1 CZK). " +
            "On a version conflict, read the current record before retrying.",
        }
      );
      server.server.setRequestHandler("tools/list", async () => ({
        tools: (await listTools(actor, actor.oauth.organizationId)).map((item): Tool => ({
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
      }));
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
  withBearer(request, "mcp", (actor) => transport(actor).fetch(request));
export const POST = handle;
export const GET = handle;
export const DELETE = handle;
