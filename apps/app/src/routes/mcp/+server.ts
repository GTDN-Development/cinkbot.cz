import { createMcpHandler, McpServer, type Tool } from "@modelcontextprotocol/server";
import type { OAuthActor } from "@cinkbot/core";
import { withBearer } from "../../lib/server/oauth.ts";
import { failure, listTools, useTool } from "../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

function transport(actor: OAuthActor) {
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "cinkbot", version: "0.1.0" },
        { capabilities: { tools: {} } }
      );
      server.server.setRequestHandler("tools/list", async () => ({
        tools: (await listTools(actor, actor.oauth.organizationId)).map((item): Tool => ({
          name: item.name,
          description: item.description,
          inputSchema: item.inputSchema as Tool["inputSchema"],
          outputSchema: item.outputSchema as Tool["outputSchema"],
          annotations: {
            readOnlyHint: item.readOnly,
            idempotentHint: item.readOnly,
            openWorldHint: item.name === "lookup_customer_in_ares",
          },
        })),
      }));
      server.server.setRequestHandler("tools/call", async ({ params }) => {
        try {
          const result = await useTool(actor, params.name, params.arguments ?? {});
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
