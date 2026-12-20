// ČNB decree 169/2011, annex. From right to left each weight doubles modulo 11.
function passesModulo11(part: string) {
  let remainder = 0;
  for (const digit of part) remainder = (remainder * 2 + Number(digit)) % 11;
  return remainder === 0;
}

export function czechIban(account: string) {
  const parts = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(account);
  if (!parts) return null;
  const [, prefix = "", number, bank] = parts;
  if (bank === "0000" || number.replaceAll("0", "").length < 2) return null;
  if (!passesModulo11(prefix) || !passesModulo11(number)) return null;

  const domestic = bank + prefix.padStart(6, "0") + number.padStart(10, "0");
  // ISO 13616 moves CZ00 to the end and encodes C as 12 and Z as 35.
  const check = 98n - (BigInt(domestic + "123500") % 97n);
  return "CZ" + String(check).padStart(2, "0") + domestic;
}

// QR Platba limits the amount to 10 characters including the decimal point.
// Reject unrepresentable payments to avoid a scanner silently truncating a field.
export function paymentQrPayload(
  account: string,
  grossHalere: number,
  variableSymbol: string | null
): string | null {
  if (!Number.isInteger(grossHalere) || grossHalere < 1 || grossHalere > 999_999_999) return null;
  if (variableSymbol !== null && !/^\d{1,10}$/.test(variableSymbol)) return null;
  const iban = czechIban(account);
  if (!iban) return null;

  const digits = String(grossHalere).padStart(3, "0");
  const amount = digits.slice(0, -2) + "." + digits.slice(-2);
  const symbol = variableSymbol === null ? "" : "*X-VS:" + variableSymbol;
  return `SPD*1.0*ACC:${iban}*AM:${amount}*CC:CZK${symbol}`;
}
