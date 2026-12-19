import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import type { SupplierSettings } from "@cinkbot/core/supplier";
import { getSupplierSettings, saveSupplierSettings } from "../supplier.remote.ts";
import { saveErrors, validateSupplier } from "../supplier-form.ts";
import { viewHref } from "../navigation.ts";

function failure(status: number, error: string, draft?: SupplierSettings) {
  return fail(status, { action: "saveSettings", error, draft });
}

// Non-scripted browsers submit just one settings panel. Merge it with the stored record,
// but always pass the version the owner saw, even if a different tab has saved since.
export async function saveSettings({ request, url }: RequestEvent) {
  const form = await request.formData();
  const organizationId = url.searchParams.get("business");
  const view = url.searchParams.get("view");
  if (
    !organizationId ||
    organizationId !== form.get("organizationId") ||
    (view !== "supplier" && view !== "bank")
  ) {
    return failure(400, saveErrors.invalid_input);
  }
  const settings = await getSupplierSettings({ organizationId });
  const value = (key: string) => String(form.get(key) ?? "");
  const number = (key: string) => (value(key).trim() ? Number(value(key)) : NaN);
  const draft = { ...settings, version: number("version") };
  if (view === "bank") {
    draft.bankAccount = value("bankAccount");
  } else {
    for (const key of [
      "name",
      "ico",
      "dic",
      "subtitle",
      "street",
      "city",
      "postalCode",
      "registry",
      "email",
      "phone",
      "numberPrefix",
      "emailTemplate",
    ] as const) {
      if (form.has(key)) draft[key] = value(key);
    }
    Object.assign(draft, {
      vatStatus: value("vatStatus"),
      numberFormat: value("numberFormat"),
      nextNumber: number("nextNumber"),
      dueDays: number("dueDays"),
      variableSymbol: value("variableSymbol") === "yes",
    });
  }
  const parsed = validateSupplier(draft);
  if (!parsed.value) {
    return failure(400, saveErrors.invalid_input, draft);
  }
  const result = await saveSupplierSettings(parsed.value);
  if (!result.ok) {
    return failure(result.reason === "conflict" ? 409 : 403, saveErrors[result.reason]);
  }
  redirect(303, viewHref(organizationId, view) + "&saved=1");
}
