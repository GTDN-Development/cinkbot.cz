import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { invoiceAppearance, logoMaxBytes, type SupplierSettings } from "@cinkbot/core/supplier";
import { getSupplierSettings, saveSupplierSettings } from "../supplier.remote.ts";
import { saveErrors, setDefaultBankAccount, validateSupplier } from "../supplier-form.ts";
import { routeView, viewHref } from "../navigation.ts";
import { profileForAction } from "./profiles.ts";

function failure(status: number, error: string, draft?: SupplierSettings) {
  return fail(status, { action: "saveSettings", error, draft });
}

// Non-scripted browsers submit just one settings panel. Merge it with the stored record,
// but always pass the version the owner saw, even if a different tab has saved since.
export async function saveSettings(event: RequestEvent) {
  const form = await event.request.formData();
  const view = routeView(event.route.id);
  if (view !== "supplier" && view !== "bank" && view !== "appearance")
    return failure(400, saveErrors.invalid_input);
  const { id: organizationId, slug } = await profileForAction(event, form.get("organizationId"));
  const settings = await getSupplierSettings({ organizationId });
  const value = (key: string) => String(form.get(key) ?? "");
  const number = (key: string) => (value(key).trim() ? Number(value(key)) : NaN);
  const draft = { ...settings, version: number("version") };
  let logoChange: string | null | undefined;
  if (view === "appearance") {
    const logo = form.get("logo");
    if (logo instanceof File && logo.size) {
      if (logo.size > logoMaxBytes || form.has("removeLogo"))
        return failure(422, saveErrors.invalid_logo);
      logoChange = Buffer.from(await logo.arrayBuffer()).toString("base64");
    } else if (form.get("removeLogo") === "yes") logoChange = null;
    if (!["yes", "no"].includes(value("qrPayment"))) return failure(400, saveErrors.invalid_input);
    const appearance = invoiceAppearance.safeParse({
      template: value("template"),
      color: value("color"),
      qrPayment: value("qrPayment") === "yes",
    });
    if (!appearance.success) return failure(400, saveErrors.invalid_input);
    draft.appearance = appearance.data;
  } else if (view === "bank") {
    if (form.has("bankAccount")) draft.bankAccount = value("bankAccount");
    // Older forms only submit the default. Preserve all other accounts in that case.
    draft.additionalBankAccounts = form.has("additionalBankAccounts")
      ? form.getAll("additionalBankAccounts").map(String)
      : [...settings.additionalBankAccounts];
    if (value("newBankAccount").trim()) draft.additionalBankAccounts.push(value("newBankAccount"));
    const selected = value("defaultBankAccount");
    if (/^\d+$/.test(selected)) setDefaultBankAccount(draft, Number(selected));
    draft.additionalBankAccounts = draft.additionalBankAccounts.filter((account) => account.trim());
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
  const result = await saveSupplierSettings({ ...parsed.value, logoChange });
  if (!result.ok) {
    const status = {
      conflict: 409,
      invalid_logo: 422,
      storage: 503,
      invalid_input: 400,
      access_denied: 403,
      rate_limited: 429,
      duplicate: 409,
      not_found: 404,
    };
    return failure(status[result.reason], saveErrors[result.reason]);
  }
  redirect(303, viewHref(slug, view) + "?saved=1");
}
