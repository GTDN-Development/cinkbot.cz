import { profileActions } from "#lib/server/account-actions.ts";
import { saveSettings } from "#lib/server/supplier-form.ts";
export { supplierPanel as load } from "#lib/server/profile-pages.ts";
export const actions = { ...profileActions, saveSettings };
