import type { NoticeFields } from "./fields.ts";

// Individual E-mail Push lines have a clock time but no booking day or VS.
// The AV field is free text. These notices are for display only.
export function mbank(text: string): NoticeFields | null {
  if (text.includes("\n")) return null;
  const notice = text.match(
    /^(?:[01]\d|2[0-3]):[0-5]\d mBank: Prichozi platba z uc\. \.{3}\d{5}\/\d{4} na uc\. (\d{2,10}) castka (\d+,\d\d) CZK; AV:[^;]{0,150}; Dostup\.zust: ?(-?\d+,\d\d) CZK(?:; Vlast\.prostr: -?\d+,\d\d CZK)?\.?$/
  );
  if (!notice) return null;
  return {
    account: notice[1] + "/6210",
    amount: notice[2],
    balance: { kind: "available", amount: notice[3] },
  };
}
