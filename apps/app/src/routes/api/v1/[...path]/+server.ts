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
      const result = await useTool(actor, operation.name, input);
      return json(result, {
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
