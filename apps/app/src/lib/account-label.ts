import { accountKey } from "@cinkbot/core/supplier";

// Bank notices can use different zero padding. Keep the actual number visible
// and don't guess when a legacy profile has more than one matching name.
export function accountLabel(account: string, labels?: Record<string, string>) {
  if (!account || !labels) return account;
  let name = Object.hasOwn(labels, account) ? labels[account] : undefined;
  if (!name) {
    const key = accountKey(account);
    const matches = Object.keys(labels).filter((number) => accountKey(number) === key);
    if (matches.length === 1) name = labels[matches[0]];
  }
  return name ? name + " · " + account : account;
}
