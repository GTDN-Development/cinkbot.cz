import nodemailer from "nodemailer";
import { z } from "zod";

export function smtpSettings(env: NodeJS.ProcessEnv) {
  const host = env.SMTP_HOST?.trim();
  const port = Number(env.SMTP_PORT || 587);
  const user = env.SMTP_USER;
  const pass = env.SMTP_PASSWORD;
  const capture = env.SMTP_LOCAL_CAPTURE === "true";
  const mailpit = host === "mailpit" || host === "mailpit.railway.internal";
  if (capture && (!mailpit || port !== 1025 || user || pass))
    throw new Error("Local capture requires the private Mailpit service without credentials.");
  const local = capture || host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Configure SMTP_HOST and SMTP_PORT before sending email.");
  if (!!user !== !!pass) throw new Error("Set both SMTP_USER and SMTP_PASSWORD.");
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: !local && port !== 465,
    ignoreTLS: local && port !== 465 && !user,
    auth: user && pass ? { user, pass } : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 45_000,
  };
}

export function smtpTransport(env: NodeJS.ProcessEnv) {
  const from = z.email().safeParse(env.INVOICE_MAIL_FROM);
  if (!from.success) throw new Error("Configure INVOICE_MAIL_FROM before sending email.");
  const smtp = nodemailer.createTransport(smtpSettings(env));
  return { from: from.data, smtp };
}

export type AccountEmail =
  | { kind: "verify" | "reset"; email: string; otp: string }
  | {
      kind: "invite";
      email: string;
      url: string;
      organization: string;
      role: "clerk" | "accountant";
    };

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function accountContent(message: AccountEmail) {
  if (message.kind === "invite") {
    const url = z.url({ protocol: /^https?$/ }).parse(message.url);
    const profile = message.organization.replace(/[\p{Cc}\u2028\u2029]/gu, " ");
    const role = message.role === "accountant" ? "Účetní" : "Fakturant";
    return {
      subject: "Pozvánka k fakturaci v Cinkbotu",
      intro: `Vlastník profilu „${profile}“ vás zve do týmu. Vaše role bude ${role}.`,
      value: url,
      action: `<a href="${escapeHtml(url)}" style="display:inline-block;background:#2a1832;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">Otevřít pozvánku</a>`,
      note: "Pozvánka platí 48 hodin. Pokud profil neznáte, tento e-mail ignorujte.",
    };
  }

  const otp = z
    .string()
    .regex(/^\d{6}$/)
    .parse(message.otp);
  const verify = message.kind === "verify";
  return {
    subject: verify ? "Ověření e-mailové adresy v Cinkbotu" : "Obnovení hesla v Cinkbotu",
    intro: verify
      ? "Pro ověření e-mailové adresy zadejte v Cinkbotu tento kód."
      : "Pro nastavení nového hesla zadejte v Cinkbotu tento kód.",
    value: otp,
    action: `<strong style="font-size:28px;letter-spacing:4px">${otp}</strong>`,
    note: "Kód platí 10 minut. Nikomu ho nesdělujte. Pokud jste o kód nežádali, tento e-mail ignorujte.",
  };
}

export async function sendAccountEmail(message: AccountEmail): Promise<void> {
  try {
    const recipient = z.email().max(254).parse(message.email);
    const { subject, intro, value, action, note } = accountContent(message);
    const { from, smtp } = smtpTransport(process.env);
    const result = await smtp.sendMail({
      envelope: { from, to: [recipient] },
      from: { name: "Cinkbot", address: from },
      to: { name: "", address: recipient },
      subject,
      text: [intro, value, note, "Cinkbot"].join("\n\n"),
      html: `<div lang="cs" style="max-width:480px;margin:auto;padding:24px;color:#2a1832;font:16px/1.5 Arial,sans-serif">
  <strong>Cinkbot</strong>
  <h1 style="font-size:22px">${subject}</h1>
  <p>${escapeHtml(intro)}</p>
  <p>${action}</p>
  <p style="font-size:14px;color:#685f6d">${note}</p>
</div>`,
    });
    if (result.accepted.length === 1) return;
  } catch {
    // SMTP responses and validation errors can contain private message data.
  }
  throw new Error("E-mail se nepodařilo odeslat.");
}
