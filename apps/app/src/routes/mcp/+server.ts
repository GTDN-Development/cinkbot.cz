import { createMcpHandler, McpServer, type Tool } from "@modelcontextprotocol/server";
import { OperationError, type OAuthActor, type Permission } from "@cinkbot/core";
import { callFileTool, fileError, listFileTools } from "../../lib/server/mcp-files.ts";
import { mcpGuidance } from "../../lib/server/mcp-instructions.ts";
import { withBearer } from "../../lib/server/oauth.ts";
import { failure, listTools, useTool } from "../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

function transport(actor: OAuthActor, permissions: readonly Permission[]) {
  const { instructions, missing } = mcpGuidance(permissions);
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: "cinkbot", version: "0.1.0" },
        {
          capabilities: { tools: {} },
          instructions,
        }
      );
      server.server.setRequestHandler("tools/list", async () => {
        const { organizationId } = actor.oauth;
        const tools = [
          ...listTools("mcp", organizationId, permissions),
          ...listFileTools(organizationId, permissions),
        ];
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
      server.server.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
        try {
          const args = params.arguments ?? {};
          const { organizationId } = actor.oauth;
          if ("organizationId" in args && args.organizationId !== organizationId)
            throw new OperationError("access_denied");
          const input = { ...args, organizationId };
          const file = await callFileTool(actor, permissions, params.name, input, mcpReq.signal);
          if (file) return file;
          const result = await useTool(actor, params.name, input);
          return {
            structuredContent: result,
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
          };
        } catch (cause) {
          const error = fileError(cause) ?? failure(cause).error;
          return {
            isError: true,
            structuredContent: { error },
            content: [{ type: "text" as const, text: "[" + error.code + "] " + error.message }],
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
