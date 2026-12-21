import { recurringEditor } from "#lib/server/recurring-pages.ts";
export { profileActions as actions } from "#lib/server/account-actions.ts";
export const load = recurringEditor("edit");
