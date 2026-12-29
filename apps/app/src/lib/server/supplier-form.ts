import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { updateBusinessProfile } from "@cinkbot/core";
import type { ProfileColor } from "@cinkbot/core/profile-colors";
import { invoiceAppearance, logoMaxBytes, type SupplierSettings } from "@cinkbot/core/supplier";
import { getSupplierSettings, saveSupplierSettings } from "../supplier.remote.ts";
import {
  addressError,
  labelAccounts,
  saveErrors,
  setAccountLabel,
  setDefaultBankAccount,
  validateSupplier,
} from "../supplier-form.ts";
import { routeView, supplierViews, viewHref } from "../navigation.ts";
import { profileForAction } from "./profiles.ts";

function failure(
  status: number,
  error: string,
  draft?: SupplierSettings,
  address?: string,
  profileColor?: ProfileColor
) {
  return fail(status, { action: "saveSettings", error, draft, address, profileColor });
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
    // Read names before swapping the default or removing empty rows. A browser
    // without JS keeps the former name in the field when the number changes.
    const labels = form.getAll("bankAccountLabels").map(String);
    const previous = [settings.bankAccount, ...settings.additionalBankAccounts];
    labelAccounts(draft, settings).forEach((account, index) => {
      const label = labels[index];
      if (label === undefined) return;
      const original = previous[index];
      if (original !== account && label.trim() === (settings.bankAccountLabels?.[original] ?? ""))
        return;
      setAccountLabel(draft, account, label);
    });
    const selected = value("defaultBankAccount");
    if (/^\d+$/.test(selected)) setDefaultBankAccount(draft, Number(selected));
    draft.additionalBankAccounts = draft.additionalBankAccounts.filter((account) => account.trim());
  } else if (view === "defaults") {
    draft.numberFormat = value("numberFormat") as SupplierSettings["numberFormat"];
    if (form.has("numberPrefix")) draft.numberPrefix = value("numberPrefix");
    if (form.has("numberDigits")) draft.numberDigits = number("numberDigits");
    if (form.has("numberSeparator"))
      draft.numberSeparator = value("numberSeparator") as SupplierSettings["numberSeparator"];
    if (number("seriesYear") !== settings.seriesYear) return failure(409, saveErrors.conflict);
    draft.nextNumber = number("nextNumber");
    draft.variableSymbol = value("variableSymbol") === "yes";
    draft.dueDays = number("dueDays");
    if (form.has("defaultPaymentMethod"))
      draft.defaultPaymentMethod = value(
        "defaultPaymentMethod"
      ) as SupplierSettings["defaultPaymentMethod"];
    for (const key of [
      "defaultUnit",
      "defaultIntro",
      "emailSubject",
      "emailTemplate",
      "reminderSubject",
      "reminderTemplate",
    ] as const) {
      if (form.has(key)) draft[key] = value(key).replaceAll("\r\n", "\n");
    }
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
  const address = view === "supplier" && form.has("slug") ? value("slug").trim() : undefined;
  const color = updateBusinessProfile.input.shape.profileColor.safeParse(
    address !== undefined && (form.has("profileColor") || form.has("originalProfileColor"))
      ? { expected: value("originalProfileColor"), value: value("profileColor") }
      : undefined
  );
  if (!color.success) return failure(400, saveErrors.invalid_input, draft, address);
  const profileColor = color.data;
  const reject = (status: number, message: string) =>
    failure(status, message, draft, address, profileColor?.value);
  const parsed = validateSupplier(draft, settings);
  if (!parsed.value) {
    return reject(400, saveErrors.invalid_input);
  }
  let avatar: Uint8Array<ArrayBuffer> | null | undefined;
  if (address !== undefined) {
    if (addressError(address)) return reject(400, addressError(address));
    const file = form.get("avatar");
    if (file instanceof File && (file.name || file.size)) {
      if (form.has("removeAvatar") || file.size > logoMaxBytes)
        return reject(422, saveErrors.invalid_avatar);
      avatar = new Uint8Array(await file.arrayBuffer());
    } else if (form.has("removeAvatar")) avatar = null;
  }
  const result = await saveSupplierSettings(
    address === undefined
      ? { ...parsed.value, ...images }
      : {
          settings: parsed.value,
          userId: value("userId"),
          expectedSlug: event.params.slug!,
          slug: address,
          profileColor: profileColor?.expected === profileColor?.value ? undefined : profileColor,
          originalAvatar: value("originalAvatar") || null,
          avatar,
        }
  );
  if (!result.ok) {
    const status = {
      conflict: 409,
      invalid_logo: 422,
      invalid_avatar: 422,
      storage: 503,
      invalid_input: 400,
      access_denied: 403,
      rate_limited: 429,
      duplicate: 409,
      not_found: 404,
    };
    return reject(status[result.reason], saveErrors[result.reason]);
  }
  redirect(303, viewHref(address ?? slug, view) + "?saved=1");
}
