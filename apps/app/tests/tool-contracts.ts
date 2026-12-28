import { expect } from "@playwright/test";
import { delegatedPermissions } from "@cinkbot/core";
import { listTools } from "../src/lib/server/tools.ts";

type JsonContent = {
  content: {
    "application/json": { schema: { properties: Record<string, unknown>; required?: string[] } };
  };
};
export type Contract = {
  operationId: string;
  "x-required-scope": string;
  "x-required-scopes": string[];
  parameters: { name: string; in: string; required: boolean; schema: unknown }[];
  requestBody?: JsonContent;
  responses: Record<string, JsonContent>;
};

// Omit one scope at a time. Full and read-only grants alone cannot catch an
// operation that has stopped checking one of several required permissions.
export function expectToolPermissions(operations: Contract[]) {
  const all = delegatedPermissions("owner");
  for (const op of operations) {
    expect(op["x-required-scopes"][0], op.operationId).toBe(op["x-required-scope"]);
  }
  for (const surface of ["mcp", "webmcp"] as const) {
    for (const omitted of all) {
      const permissions = all.filter((scope) => scope !== omitted);
      const expected = operations
        .filter((op) => !op["x-required-scopes"].includes(omitted))
        .map((op) => op.operationId);
      const tools = listTools(surface, "profile", permissions);
      expect(tools.map((tool) => tool.name).sort(), surface + " without " + omitted).toEqual(
        expected.sort()
      );
    }
  }
}

// Compare the actual client-visible schemas. Only identity binding, path/query
// parameters and the optional REST download format differ between transports.
export function expectToolSchemas(
  operations: Contract[],
  surface: "mcp" | "webmcp",
  organizationId: string,
  tools: { name: string; inputSchema: Record<string, unknown>; outputSchema?: unknown }[]
) {
  for (const op of operations) {
    const label = surface + " " + op.operationId;
    const tool = tools.find(({ name }) => name === op.operationId);
    if (!tool) throw new Error("Missing " + label);
    const body = op.requestBody?.content["application/json"].schema;
    const properties = { ...body?.properties };
    const required = [...(body?.required ?? [])];
    for (const param of op.parameters) {
      if (op.operationId === "export_invoices" && param.in === "query" && param.name === "format")
        continue;
      properties[param.name] = param.schema;
      if (param.required) required.push(param.name);
    }
    properties.organizationId = { type: "string", const: organizationId };
    if (surface === "webmcp") required.push("organizationId");
    const actual = tool.inputSchema;
    expect(
      {
        ...actual,
        required: Array.isArray(actual.required) ? [...actual.required].sort() : actual.required,
      },
      label + " input"
    ).toEqual({
      ...(body ?? { type: "object", additionalProperties: false }),
      properties,
      required: required.sort(),
    });
    const success = op.responses[200] ?? op.responses[201];
    expect(tool.outputSchema, label + " output").toEqual(
      success.content["application/json"].schema
    );
  }
}
