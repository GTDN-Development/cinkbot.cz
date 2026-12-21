import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { invoiceAppearance, logoMaxBytes, type SupplierSettings } from "@cinkbot/core/supplier";
import { getSupplierSettings, saveSupplierSettings } from "../supplier.remote.ts";
import { saveErrors, setDefaultBankAccount, validateSupplier } from "../supplier-form.ts";
import { routeView, supplierViews, viewHref } from "../navigation.ts";
import { profileForAction } from "./profiles.ts";

function failure(status: number, error: string, draft?: SupplierSettings) {
  return fail(status, { action: "saveSettings", error, draft });
}

// Non-scripted browsers submit just one settings panel. Merge it with the stored record,
// but always pass the version the owner saw, even if a different tab has saved since.
export async function saveSettings(event: RequestEvent) {
  const form = await event.request.formData();
  const view = routeView(event.route.id);
  if (!view || !supplierViews.some((panel) => panel === view))
    return failure(400, saveErrors.invalid_input);
  const { id: organizationId, slug } = await profileForAction(event, form.get("organizationId"));
  const settings = await getSupplierSettings({ organizationId });
  const value = (key: string) => String(form.get(key) ?? "");
  const number = (key: string) => (value(key).trim() ? Number(value(key)) : NaN);
  const draft = { ...settings, version: number("version") };
  const images: { logoChange?: string | null; stampChange?: string | null } = {};
  if (view === "appearance") {
    for (const kind of ["logo", "stamp"] as const) {
      const file = form.get(kind);
      const remove = kind === "logo" ? "removeLogo" : "removeStamp";
      const field = `${kind}Change` as const;
      if (file instanceof File && file.size) {
        if (file.size > logoMaxBytes || form.has(remove))
          return failure(422, saveErrors.invalid_logo);
        images[field] = Buffer.from(await file.arrayBuffer()).toString("base64");
      } else if (form.get(remove) === "yes") images[field] = null;
    }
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
  } else if (view === "defaults") {
    draft.numberFormat = value("numberFormat") as SupplierSettings["numberFormat"];
    if (form.has("numberPrefix")) draft.numberPrefix = value("numberPrefix");
    draft.nextNumber = number("nextNumber");
    draft.variableSymbol = value("variableSymbol") === "yes";
    draft.dueDays = number("dueDays");
    draft.emailTemplate = value("emailTemplate");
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
    ] as const) {
      if (form.has(key)) draft[key] = value(key);
    }
    draft.vatStatus = value("vatStatus") as SupplierSettings["vatStatus"];
  }
  const parsed = validateSupplier(draft);
  if (!parsed.value) {
    return failure(400, saveErrors.invalid_input, draft);
  }
  const result = await saveSupplierSettings({ ...parsed.value, ...images });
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
