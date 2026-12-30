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
  if (
    tools.has("read_dashboard") ||
    tools.has("read_invoice_activity") ||
    tools.has("read_customer_rankings")
  )
    hints.push(
      "Reports default to year to date in Prague. Use period or inclusive from and to dates. Balances span all years."
    );
  if (tools.has("read_invoice"))
    hints.push(
      "Use download_invoice_pdf or download_invoice_export for files up to 4 MiB. Export requires a matching snapshot."
    );
  if (
    tools.has("request_team_change") ||
    tools.has("request_bank_change") ||
    tools.has("request_security_change")
  )
    hints.push(
      "Proposals stay pending until the user decides or they expire. Give approvalUrl to the user to confirm privately in Cinkbot. Never request credentials."
    );
  if (tools.has("update_invoice_settings"))
    hints.push(
      "Preview invoice settings with the current version, seriesYear and accountingVersion before updating."
    );
  if (tools.has("read_dashboard"))
    hints.push("Use read_dashboard totals and rows for the selected period.");
  if (tools.has("read_invoice_activity_rows"))
    hints.push(
      "Use read_invoice_activity for totals and read_invoice_activity_rows for documents (invoiced) or payments and refunds (received)."
    );
  if (tools.has("list_notifications"))
    hints.push(
      "Use list_notifications with unreadOnly for unread invoice alerts. Bank notices are excluded."
    );
  if (tools.has("preview_vat_change"))
    hints.push(
      "Check preview_vat_change for affected drafts and schedules before a VAT status change."
    );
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
