// Compare the domestic prefix and base number without padding. A bank code
// always has four digits. Do not rewrite the account printed on a document.
export function accountKey(account: string) {
  return account.replace(/^0+-/, "").replace(/(^|-)0+(?=\d)/g, "$1");
}

// Bound the lookup by the Czech field lengths so historical snapshots and
// receipt IDs can be found with ordinary equality, including indexed IDs.
export function accountSpellings(account: string) {
  const parts = /^(?:(\d{1,6})-)?(\d{1,10})\/(\d{4})$/.exec(accountKey(account));
  if (!parts) return [account];
  const [, prefix = "", number, code] = parts;
  const result: string[] = [];
  for (let p = prefix.length; p <= 6; p++) {
    const start = p ? prefix.padStart(p, "0") + "-" : "";
    for (let n = Math.max(2, number.length); n <= 10; n++)
      result.push(start + number.padStart(n, "0") + "/" + code);
  }
  return result;
}
