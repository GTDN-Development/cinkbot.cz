import { canExecute, type Permission } from "@cinkbot/core";
import { importReads, missingImportReads } from "../import-access.ts";
import { routes } from "./tools.ts";

export function mcpGuidance(permissions: readonly Permission[]) {
  // The stateless transport creates a server per request. Match tools/list without
  // constructing every input and output schema for each tools/call.
  const available = routes.filter(([, , op]) => canExecute(permissions, op));
  const tools = new Set(available.map(([, , op]) => op.name));
  const missing = missingImportReads(permissions);
  if (!tools.size)
    return {
      instructions:
        "No tools are available. Ask the user to review access in Nastavení → Moje propojení, then refresh tools/list.",
      missing,
    };

  const hints = [
    "Use only tools listed for the authorized profile. Omit organizationId only at the top level. Keep nested organizationId fields.",
    "Use integer haléře (100 = 1 CZK).",
  ];
  if (tools.has("search_workspace")) hints.push("Find IDs with search_workspace.");
  else if (tools.has("list_customers"))
    hints.push("Find customers by name, IČO or email with list_customers.");
  if (tools.has("list_invoice_summaries") && tools.has("read_invoice"))
    hints.push("Use list_invoice_summaries for lists and read_invoice for details.");
  if (tools.has("prepare_invoice") && tools.has("preview_invoice"))
    hints.push(
      "Start new invoices with prepare_invoice. Check preview_invoice for blockers before issuing."
    );
  if (tools.has("import_invoice"))
    hints.push(
      tools.has("preview_invoice_import")
        ? "For historical invoices use preview_invoice_import before import_invoice."
        : "Use import_invoice for historical invoices."
    );
  if (available.some(([, , op]) => op.kind === "write")) {
    if (available.some(([, , op]) => op.name.startsWith("preview_")))
      hints.push("Check previews before writing. They reserve nothing.");
    hints.push("On conflict, recheck current data before retrying.");
  }
  if (missing.length) {
    const reads = missing.map((scope) => scope + " (" + importReads[scope].tools + ")");
    hints.push(
      "Import verification cannot use " + reads.join(", ") + ".",
      "Ask the user to enable needed reads in Nastavení → Moje propojení. For new scopes, reauthorize the same profile. Refresh tools/list."
    );
  }
  return { instructions: hints.join(" "), missing };
}
