import { z } from "zod";
import {
  readDashboard,
  readInvoiceSettings,
  previewInvoiceSettings,
  patchInvoiceSettings,
  readPreferences,
  updatePreferences,
  readBankSettings,
  readTeamAccess,
  readSecurity,
  requestTeamChange,
  readTeamChange,
  requestBankChange,
  readBankChange,
  requestSecurityChange,
  readSecurityChange,
  listMemberNotifications,
  countMemberNotifications,
  searchWorkspace,
  previewAccountingExport,
  readBillingProfile,
  previewVatChange,
  patchBillingProfile,
  previewBulkCorrections,
  applyBulkCorrections,
  listInvoices,
  listInvoiceSummaries,
  readInvoiceActivity,
  readInvoiceActivityRows,
  listInvoiceTags,
  saveInvoiceTag,
  deleteInvoiceTag,
  updateInvoiceTags,
  readCustomerBilling,
  readCustomerRankings,
  exportInvoices,
  listInvoiceBankAccounts,
  prepareInvoice,
  prepareInvoiceCopy,
  previewRecurringInvoice,
  readInvoice,
  readInvoiceSources,
  issueInvoice,
  importInvoice,
  correctInvoiceBilling,
  previewInvoiceRenumbering,
  applyInvoiceRenumbering,
  previewCustomerCorrections,
  applyCustomerCorrections,
  canExecute,
  previewCreditNote,
  issueCreditNote,
  listRecurringInvoices,
  readRecurringInvoice,
  saveRecurringInvoice,
  changeRecurringInvoice,
  correctInvoice,
  previewInvoice,
  previewInvoiceCorrection,
  previewInvoiceImport,
  prepareInvoiceEmail,
  sendInvoiceEmail,
  prepareInvoiceReminder,
  sendInvoiceReminder,
  retryInvoiceEmail,
  listInvoiceEmails,
  listInvoicePayments,
  recordInvoicePayment,
  reverseInvoicePayment,
  listInvoiceNotes,
  saveInvoiceNote,
  setInvoiceLock,
  saveInvoiceDraft,
  deleteInvoiceDraft,
  createCustomer,
  createCatalogItem,
  execute,
  findCustomerByIco,
  getCustomer,
  getCatalogItem,
  listCustomers,
  listCatalogItems,
  lookupCustomerInAres,
  lookupSupplierInAres,
  OperationError,
  setCustomerArchived,
  setCatalogItemArchived,
  updateCustomer,
  updateCatalogItem,
  type Actor,
  type Permission,
} from "@cinkbot/core";
import { services } from "./services.ts";

// This is the explicit public surface. Session management and proposal approval stay outside it.
export const routes = [
  ["GET", "dashboard", readDashboard],
  ["GET", "invoice-settings", readInvoiceSettings],
  ["POST", "invoice-settings/preview", previewInvoiceSettings],
  ["PATCH", "invoice-settings", patchInvoiceSettings],
  ["GET", "preferences", readPreferences],
  ["PATCH", "preferences", updatePreferences],
  ["GET", "bank-settings", readBankSettings],
  ["GET", "team", readTeamAccess],
  ["GET", "security", readSecurity],
  ["POST", "team-changes", requestTeamChange],
  ["GET", "team-changes/{id}", readTeamChange],
  ["POST", "bank-changes", requestBankChange],
  ["GET", "bank-changes/{id}", readBankChange],
  ["POST", "security-changes", requestSecurityChange],
  ["GET", "security-changes/{id}", readSecurityChange],

  ["GET", "notifications", listMemberNotifications],
  ["GET", "notifications/count", countMemberNotifications],
  ["GET", "search", searchWorkspace],
  ["GET", "billing-profile", readBillingProfile],
  ["GET", "billing-profile/vat-change/preview", previewVatChange],
  ["POST", "billing-profile/ares", lookupSupplierInAres],
  ["PATCH", "billing-profile", patchBillingProfile],
  ["GET", "customers", listCustomers],
  ["POST", "customers", createCustomer],
  ["POST", "customers/ares", lookupCustomerInAres],
  ["GET", "customers/by-ico", findCustomerByIco],
  ["GET", "customers/{id}", getCustomer],
  ["PUT", "customers/{id}", updateCustomer],
  ["PATCH", "customers/{id}", setCustomerArchived],
  ["GET", "catalog", listCatalogItems],
  ["POST", "catalog", createCatalogItem],
  ["GET", "catalog/{id}", getCatalogItem],
  ["PUT", "catalog/{id}", updateCatalogItem],
  ["PATCH", "catalog/{id}", setCatalogItemArchived],
  ["GET", "recurring-invoices", listRecurringInvoices],
  ["GET", "recurring-invoices/{id}", readRecurringInvoice],
  ["POST", "recurring-invoices/{id}/preview", previewRecurringInvoice],
  ["PUT", "recurring-invoices/{id}", saveRecurringInvoice],
  ["PATCH", "recurring-invoices/{id}", changeRecurringInvoice],
  ["GET", "invoice-tags", listInvoiceTags],
  ["POST", "invoice-tags", saveInvoiceTag],
  ["POST", "invoice-tags/delete", deleteInvoiceTag],
  ["PATCH", "invoice-tags", updateInvoiceTags],
  ["GET", "invoices", listInvoices],
  ["GET", "invoices/summaries", listInvoiceSummaries],
  ["GET", "invoices/activity", readInvoiceActivity],
  ["GET", "invoices/activity/rows", readInvoiceActivityRows],
  ["GET", "invoices/customer-billing", readCustomerBilling],
  ["GET", "invoices/customer-rankings", readCustomerRankings],
  ["POST", "invoices/export", exportInvoices],
  ["POST", "invoices/export/preview", previewAccountingExport],
  ["GET", "invoices/prepare", prepareInvoice],
  ["GET", "invoices/bank-accounts", listInvoiceBankAccounts],
  ["POST", "invoices/sources", readInvoiceSources],
  ["POST", "invoices/renumber/preview", previewInvoiceRenumbering],
  ["POST", "invoices/renumber/apply", applyInvoiceRenumbering],
  ["POST", "invoices/supplier-corrections/preview", previewBulkCorrections],
  ["POST", "invoices/supplier-corrections/apply", applyBulkCorrections],
  ["POST", "invoices/customer-corrections/preview", previewCustomerCorrections],
  ["POST", "invoices/customer-corrections/apply", applyCustomerCorrections],
  ["GET", "invoices/{id}", readInvoice],
  ["GET", "invoices/{id}/copy", prepareInvoiceCopy],
  ["PUT", "invoices/{id}", saveInvoiceDraft],
  ["DELETE", "invoices/{id}", deleteInvoiceDraft],
  ["POST", "invoices/{id}/preview", previewInvoice],
  ["POST", "invoices/{id}/issue", issueInvoice],
  ["POST", "invoices/{id}/import", importInvoice],
  ["POST", "invoices/{id}/import/preview", previewInvoiceImport],
  ["POST", "invoices/{id}/billing", correctInvoiceBilling],
  ["POST", "invoices/{id}/credits/preview", previewCreditNote],
  ["POST", "invoices/{id}/credits", issueCreditNote],
  ["POST", "invoices/{id}/corrections", correctInvoice],
  ["POST", "invoices/{id}/corrections/preview", previewInvoiceCorrection],
  ["GET", "invoices/{id}/email", prepareInvoiceEmail],
  ["GET", "invoices/{id}/emails", listInvoiceEmails],
  ["POST", "invoices/{id}/emails", sendInvoiceEmail],
  ["POST", "invoices/{id}/emails/retry", retryInvoiceEmail],
  ["GET", "invoices/{id}/reminder", prepareInvoiceReminder],
  ["POST", "invoices/{id}/reminders", sendInvoiceReminder],
  ["GET", "invoices/{id}/payments", listInvoicePayments],
  ["POST", "invoices/{id}/payments", recordInvoicePayment],
  ["POST", "invoices/{id}/payments/reverse", reverseInvoicePayment],
  ["PUT", "invoices/{id}/lock", setInvoiceLock],
  ["GET", "invoices/{id}/notes", listInvoiceNotes],
  ["PUT", "invoices/{id}/notes", saveInvoiceNote],
] as const;

const operations: Parameters<typeof execute>[2][] = routes.map(([, , operation]) => operation);

function toSchema(shape: z.ZodType, io: "input" | "output") {
  const { $schema: _, ...json } = z.toJSONSchema(shape, { io });
  return { ...json, type: "object" as const };
}

// Only the static contract is shared. Recheck permissions and bind the profile
// on every request. Zod defaults can produce different input and output schemas.
type Schema = Readonly<ReturnType<typeof toSchema>>;
const contracts = {
  input: new WeakMap<z.ZodType, Schema>(),
  output: new WeakMap<z.ZodType, Schema>(),
};

export function schema(shape: z.ZodType, io: keyof typeof contracts) {
  const cached = contracts[io].get(shape);
  if (cached) return cached;
  const contract = toSchema(shape, io);
  contracts[io].set(shape, contract);
  return contract;
}

// Both adapters supply live permissions for this request. Tool execution
// independently rechecks authorization inside its transaction.
export function listTools(
  surface: "mcp" | "webmcp",
  organizationId: string,
  permissions: readonly Permission[]
) {
  return operations
    .filter((op) => canExecute(permissions, op))
    .map((op) => {
      const inputSchema = schema(op.input, "input");
      // Make the bound profile discoverable. execute() still checks it on every request.
      return {
        name: op.name,
        description: op.description,
        readOnly: op.kind === "read",
        // Only these two writes are strictly additive. Saves can replace existing data.
        destructive: op.kind === "write" && op !== createCustomer && op !== createCatalogItem,
        openWorld:
          op === lookupCustomerInAres ||
          op === lookupSupplierInAres ||
          op === saveRecurringInvoice ||
          op === changeRecurringInvoice ||
          op === sendInvoiceEmail ||
          op === retryInvoiceEmail ||
          op === sendInvoiceReminder,
        inputSchema: {
          ...inputSchema,
          required:
            surface === "mcp"
              ? inputSchema.required?.filter((key) => key !== "organizationId")
              : inputSchema.required,
          properties: {
            ...inputSchema.properties,
            organizationId: { type: "string", const: organizationId },
          },
        },
        outputSchema: schema(op.output, "output"),
      };
    });
}

export function useTool(actor: Actor, name: string, args: unknown) {
  const operation = operations.find((op) => op.name === name);
  if (!operation) throw new OperationError("not_found");
  return execute(services().db, actor, operation, args);
}

const problems = {
  invalid_input: [400, "Check the request fields."],
  access_denied: [403, "No access to this operation in the selected profile."],
  not_found: [404, "Record or operation not found."],
  duplicate: [
    409,
    "A matching record or request already exists. Check the current state before retrying.",
  ],
  conflict: [409, "The record has changed. Read the current version before editing."],
  rate_limited: [429, "Too many requests. Try again later."],
} as const;

export function failure(cause: unknown) {
  if (cause instanceof OperationError) {
    const [status, message] = problems[cause.code];
    if (cause.issues?.length) {
      const fields = cause.issues.map(({ field, code }) => field + " (" + code + ")").join(", ");
      return {
        status,
        error: { code: cause.code, message: "Check " + fields + ".", issues: cause.issues },
      };
    }
    return { status, error: { code: cause.code, message } };
  }
  return {
    status: 503,
    error: {
      code: "unavailable",
      message: "Cannot confirm the result. Check the current state before retrying.",
    },
  };
}

export async function jsonFields(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    throw new OperationError("invalid_input");
  }
  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new OperationError("invalid_input");
  return input as Record<string, unknown>;
}
