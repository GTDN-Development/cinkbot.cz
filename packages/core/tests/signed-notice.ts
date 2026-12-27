import { generateKeyPairSync } from "node:crypto";
import dns from "node:dns/promises";
import { dkimSign } from "mailauth/lib/dkim/sign";
import { vi } from "vitest";

// Only test messages use this ephemeral key. No production trust overrides.
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "der" },
});

export function mockBankDns() {
  return vi
    .spyOn(dns, "resolveTxt")
    .mockResolvedValue([["v=DKIM1; k=rsa; p=" + publicKey.toString("base64")]]);
}

export async function signedNotice(
  recipient: string,
  text: string,
  sentAt = new Date(),
  options: {
    from?: string;
    encoding?: string;
    headers?: string[];
    sign?: string[];
    domain?: string;
    maxBodyLength?: number;
  } = {}
): Promise<Buffer> {
  const raw = Buffer.from(
    [
      "Date: " + sentAt.toUTCString().replace(" GMT", " +0000"),
      "To: " + recipient,
      "From: " + (options.from ?? "Air Bank<info@airbank.cz>"),
      "Subject: =?utf-8?Q?Zpr=C3=A1va_z_banky?=",
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="utf-8"',
      "Content-Transfer-Encoding: " + (options.encoding ?? "8bit"),
      ...(options.headers ?? []),
      "",
      text.replace(/\r?\n/g, "\r\n"),
      "",
    ].join("\r\n")
  );
  const result = await dkimSign(raw, {
    headerList: options.sign ?? ["Date", "To", "From", "Subject"],
    signatureData: [
      {
        privateKey,
        signingDomain: options.domain ?? "airbank.cz",
        selector: "ab",
        maxBodyLength: options.maxBodyLength,
      },
    ],
  });
  if (!result.signatures) throw new Error("Could not sign test notice.");
  return Buffer.concat([Buffer.from(result.signatures), raw]);
}
