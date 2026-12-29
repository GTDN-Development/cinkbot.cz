import { createHash } from "node:crypto";
import { json } from "@sveltejs/kit";
import { listPermissions, OperationError } from "@cinkbot/core";
import { identity, services } from "../../../../lib/server/services.ts";
import { failure, jsonFields, listTools, useTool } from "../../../../lib/server/tools.ts";
import type { RequestHandler } from "./$types";

const handle: RequestHandler = async ({ request, url, params }) => {
  try {
    const current = await identity(request.headers);
    if (!current)
      return json({ error: { code: "unauthorized", message: "Sign in again." } }, { status: 401 });
    const organizationId = url.searchParams.get("business");
    if (!organizationId || current.user.id !== request.headers.get("x-cinkbot-user"))
      throw new OperationError("access_denied");
    const actor = { ...current.actor, surface: "webmcp" as const };
    if (request.method === "GET" && !params.tool) {
      const permissions = await listPermissions(services().db, actor, organizationId);
      // SvelteKit checks If-None-Match after this handler, so even a 304 requires
      // a live session and the same profile-bound, permission-filtered catalog.
      const body = JSON.stringify({ tools: listTools("webmcp", organizationId, permissions) });
      const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
      return new Response(body, { headers: { "content-type": "application/json", etag } });
    }
    if (!params.tool || request.method !== "POST") throw new OperationError("not_found");
    if (request.headers.get("origin") !== services().origin)
      throw new OperationError("access_denied");
    const input = await jsonFields(request);
    if (input.organizationId !== organizationId) throw new OperationError("access_denied");
    return json({ result: await useTool(actor, params.tool, input) });
  } catch (cause) {
    const { status, error } = failure(cause);
    return json({ error }, { status });
  }
};
export const GET = handle;
export const POST = handle;
