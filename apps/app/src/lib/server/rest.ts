import {
  OperationError,
  exportInvoices,
  previewRecurringInvoice,
  readInvoice,
  previewInvoice,
  previewInvoiceCorrection,
  previewInvoiceImport,
} from "@cinkbot/core";
import { jsonFields, routes, schema } from "./tools.ts";
import { exportFormat } from "../invoices/export.ts";

// Keep the advertised PDF previews and the renderer on the same list.
const pdfPreviews = [
  previewInvoice,
  previewInvoiceCorrection,
  previewInvoiceImport,
  previewRecurringInvoice,
] as const;
export function isInvoicePreview(
  op: (typeof routes)[number][2]
): op is (typeof pdfPreviews)[number] {
  return pdfPreviews.some((preview) => preview === op);
}

// Query fields and their wire types come from the same cached schema as OpenAPI.
// Only decode scalar values here. The operation validates bounds, formats and enums.
function queryValue(key: string, field: unknown, value: string) {
  if (field && typeof field === "object" && "type" in field) {
    if (field.type === "string") return value;
    if (field.type === "boolean" && (value === "true" || value === "false"))
      return value === "true";
    if (field.type === "integer") {
      // Only pagination historically allowed padding with leading zeroes.
      const decimal = key === "limit" || key === "offset" ? /^\d+$/ : /^(0|[1-9]\d*)$/;
      if (decimal.test(value)) return Number(value);
    }
  }
  throw new OperationError("invalid_input");
}

// JSON is the default. Honor explicit PDF requests even when a client lists
// multiple representations or supplies quality weights in the Accept header.
export function prefersPdf(accept: string | null) {
  if (!accept) return false;
  const ranges = accept
    .toLowerCase()
    .split(",")
    .map((range, index) => {
      const [type, ...parameters] = range.split(";").map((value) => value.trim());
      const q = parameters.find((parameter) => parameter.startsWith("q="));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { type, index, weight: weight > 0 && weight <= 1 ? weight : 0 };
    });
  const pdf = ranges.find(({ type }) => type === "application/pdf");
  if (!pdf?.weight) return false;
  const json = ranges.find(({ type }) => type === "application/json");
  if (json)
    return pdf.weight > json.weight || (pdf.weight === json.weight && pdf.index < json.index);
  const wildcard =
    ranges.find(({ type }) => type === "application/*") ??
    ranges.find(({ type }) => type === "*/*");
  return pdf.weight >= (wildcard?.weight ?? 0);
}

export async function resolveRequest(
  request: Request,
  url: URL,
  path: string,
  organizationId: string
) {
  const segments = path.split("/");
  const target =
    segments.length >= 2 && segments[1] && !routes.some(([, resource]) => resource === path)
      ? [segments[0], "{id}", ...segments.slice(2)].join("/")
      : path;
  const route = routes.find(
    ([method, resource]) => method === request.method && resource === target
  );
  if (!route) throw new OperationError("not_found");
  const [method, resource, operation] = route;
  const input: Record<string, unknown> = { organizationId };
  if (resource.includes("/{id}")) input.id = segments[1];
  if (method === "GET") {
    const { properties } = schema(operation.input, "input");
    for (const [key, value] of url.searchParams) {
      // The token supplies the profile, the path supplies the record, and no field can occur twice.
      if (Object.hasOwn(input, key) || !properties || !Object.hasOwn(properties, key))
        throw new OperationError("invalid_input");
      input[key] = queryValue(key, properties[key], value);
    }
  } else {
    if (url.search && operation !== exportInvoices) throw new OperationError("invalid_input");
    const fields = await jsonFields(request);
    if ("id" in fields || "organizationId" in fields) throw new OperationError("invalid_input");
    return { operation, input: { ...fields, ...input } };
  }
  return { operation, input };
}

// Only the route, method and binding of identity fields are transport-specific.
export function openApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, op] of routes) {
    const definition = schema(op.input, "input");
    const properties = { ...definition.properties };
    const parameters = [];
    delete properties.organizationId;
    if (path.includes("/{id}")) {
      parameters.push({ name: "id", in: "path", required: true, schema: properties.id });
      delete properties.id;
    }
    if (op === exportInvoices) {
      parameters.push({
        name: "format",
        in: "query",
        required: false,
        description:
          "Omit for paged JSON. Download all matching invoices with csv, excel (Czech CSV), pdf or isdoc (ZIP), or bundle (PDF, ISDOC and Czech CSV). Omit limit and offset for downloads.",
        schema: { type: "string", enum: exportFormat.options },
      });
    }
    const required = definition.required?.filter((field) => Object.hasOwn(properties, field));
    if (method === "GET") {
      for (const [name, value] of Object.entries(properties)) {
        parameters.push({ name, in: "query", required: !!required?.includes(name), schema: value });
      }
    }
    const code = method === "POST" && op.kind === "write" ? 201 : 200;
    const item = (paths["/" + path] ??= {});
    item[method.toLowerCase()] = {
      operationId: op.name,
      description: op.description,
      parameters,
      "x-required-scope": op.permission,
      "x-required-scopes": [op.permission, ...(op.additionalPermissions ?? [])],
      requestBody:
        method === "GET"
          ? undefined
          : {
              required: true,
              content: { "application/json": { schema: { ...definition, properties, required } } },
            },
      responses: {
        [code]: {
          description: "Success",
          content: {
            "application/json": { schema: schema(op.output, "output") },
            ...(op === exportInvoices
              ? {
                  "application/zip": { schema: { type: "string", format: "binary" } },
                  "text/csv": { schema: { type: "string", format: "binary" } },
                }
              : {}),
            ...(op === readInvoice || isInvoicePreview(op)
              ? { "application/pdf": { schema: { type: "string", format: "binary" } } }
              : {}),
          },
        },
        default: {
          description: "Request failed",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["error"],
                properties: {
                  error: {
                    type: "object",
                    required: ["code", "message"],
                    properties: {
                      code: { type: "string" },
                      message: { type: "string" },
                      issues: {
                        type: "array",
                        items: {
                          type: "object",
                          required: ["field", "code"],
                          properties: { field: { type: "string" }, code: { type: "string" } },
                        },
                      },
                      ...(op === exportInvoices ? { number: { type: "string" } } : {}),
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Cinkbot", version: "1.0.0" },
    servers: [{ url: "/api/v1" }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
