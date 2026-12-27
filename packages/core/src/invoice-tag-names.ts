// The workspace parses bookmarked filters before the invoice editor loads.
// Keep the URL rules shared with the API without importing the invoice schemas.
export const invoiceTagMaxLength = 40;
export const invoiceTagPattern = /^[^\x00-\x1f\x7f]+$/;

export function invoiceTagFilterName(value: string | null) {
  const name = value?.trim().normalize();
  return name && name.length <= invoiceTagMaxLength && invoiceTagPattern.test(name)
    ? name
    : undefined;
}

export function invoiceTagKey(name: string) {
  return name.trim().normalize().toLowerCase();
}
