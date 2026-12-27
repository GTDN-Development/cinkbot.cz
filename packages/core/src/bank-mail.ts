import dns from "node:dns/promises";
import { dkimVerify } from "mailauth/lib/dkim/verify";
import PostalMime from "postal-mime";

// Keep trust separate from the local preview. Review each sender and signed
// MIME layout before enabling a new bank or a new selector.
const trustedSigners = [
  { code: "3030", sender: "info@airbank.cz", domain: "airbank.cz", selector: "ab" },
];
const trustedKeys = trustedSigners.map((s) => s.selector + "._domainkey." + s.domain);
const required = ["date", "from", "to", "subject"];
const mimeFields = ["content-type", "content-transfer-encoding"];
const maxHeadersSize = 16_384;

export const maxBankMailBytes = 128 * 1024;

async function bankKey(name: string, type: string) {
  // Never send an arbitrary DNS query on behalf of an untrusted message.
  if (type !== "TXT" || !trustedKeys.includes(name.toLowerCase())) return [];
  const records = await dns.resolveTxt(name.toLowerCase());
  return records.length === 1 ? records : [];
}

export type VerifiedBankMail = { bankCode: string; sentAt: Date; text: string };

/**
 * Verify the original bytes, before decoding MIME. The recipient comes from
 * the transport envelope. Delivery headers and supplied authentication results
 * are never a source of authority. Let the transport retry temporary DNS errors.
 */
export async function verifyBankMail(
  raw: Buffer,
  recipient: string
): Promise<VerifiedBankMail | null> {
  if (!raw.length || raw.length > maxBankMailBytes || raw.includes(0)) return null;
  const header = raw.toString("latin1", 0, maxHeadersSize);
  if (!/\r?\n\r?\n/.test(header) || /\r(?!\n)/.test(header)) return null;

  const headersOnly = header.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, " ");
  if (
    headersOnly
      .split(/\r?\n/)
      .some((line) => /^(?:from|to|cc|bcc|sender):/i.test(line) && line.length > 512)
  )
    return null;

  const verified = await dkimVerify(raw, {
    strict: true,
    maxSignatures: 1,
    resolver: bankKey,
  });
  const result = verified.results[0];
  if (result?.status.result === "temperror") throw new Error("Temporary bank signature failure");
  const bank = trustedSigners.find(
    (s) => s.domain === result?.signingDomain && s.selector === result?.selector
  );
  if (
    !bank ||
    verified.results.length !== 1 ||
    result.status.result !== "pass" ||
    result.status.testing ||
    !result.signatureTimeValid ||
    result.canonBodyLengthLimited !== false ||
    result.algo !== "rsa-sha256" ||
    verified.fromSyntax !== "valid" ||
    verified.headerFrom.length !== 1 ||
    verified.headerFrom[0] !== bank.sender
  )
    return null;

  const headers = verified.headers?.parsed ?? [];
  const signed = result.signingHeaders?.headers ?? [];
  if (headers.some(({ key }) => /^(?:cc$|bcc$|resent-|sender$|content-disposition$)/.test(key))) {
    return null;
  }

  const mail = await PostalMime.parse(raw, {
    maxHeadersSize,
    maxRfc822NestingDepth: 0,
    maxPartCount: 1,
  }).catch(() => null);
  if (!mail?.text || mail.attachments.length || mail.html || mail.text.includes("\ufffd"))
    return null;
  // Both parsers must agree on exactly one copy of each relevant header.
  for (const key of ["dkim-signature", ...required, ...mimeFields]) {
    const matches = headers.filter((row) => row.key === key);
    const decoded = mail.headerLines.filter((row) => row.key === key);
    if (matches.length !== 1 || decoded.length !== 1) return null;
    const line = matches[0].line.toString();
    if (decoded[0].line !== line.replaceAll("\r\n", "\n")) return null;
    if (required.includes(key) && !signed.includes(line)) return null;
  }
  if (
    mail.from?.address !== bank.sender ||
    mail.to?.length !== 1 ||
    mail.to[0].address !== recipient
  )
    return null;

  const value = (key: string) => mail.headers.find((h) => h.key === key)?.value.trim() ?? "";
  const type = value("content-type");
  const encoding = value("content-transfer-encoding").toLowerCase();
  // Air Bank signs the body and Date/To/From/Subject. If MIME metadata isn't
  // signed, allow only its fixed UTF-8/8bit layout, with no transfer decoding.
  if (!/^text\/plain;\s*charset=(?:"utf-8"|utf-8)$/i.test(type)) return null;
  if (encoding !== "8bit") {
    if (!["base64", "quoted-printable"].includes(encoding)) return null;
    if (
      !headers
        .filter((h) => mimeFields.includes(h.key))
        .every((h) => signed.includes(h.line.toString()))
    )
      return null;
  }

  const sentAt = new Date(value("date"));
  const age = Date.now() - sentAt.getTime();
  if (!Number.isFinite(age) || age < -5 * 60_000 || age > 72 * 3_600_000) return null;
  return { bankCode: bank.code, text: mail.text, sentAt };
}
