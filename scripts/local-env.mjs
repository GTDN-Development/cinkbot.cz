import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

function localStorage() {
  return [
    "S3_ENDPOINT=http://127.0.0.1:59001",
    "S3_REGION=us-east-1",
    "S3_BUCKET=cinkbot-assets",
    "S3_AUTO_CREATE_BUCKET=true",
    `S3_ACCESS_KEY_ID=${randomBytes(10).toString("hex")}`,
    `S3_SECRET_ACCESS_KEY=${randomBytes(24).toString("hex")}`,
  ];
}

const localMail = [
  "INVOICE_MAIL_FROM=faktury@mail.cinkbot.cz",
  "NOTIFICATION_MAIL_FROM=oznameni@mail.cinkbot.cz",
  "NOTIFICATION_MAIL_REPLY_TO=info@cinkbot.cz",
  "SMTP_HOST=127.0.0.1",
  "SMTP_PORT=51025",
];

if (!existsSync(".env")) {
  const password = randomBytes(24).toString("hex");
  writeFileSync(
    ".env",
    [
      `POSTGRES_PASSWORD=${password}`,
      `DATABASE_URL=postgresql://cinkbot:${password}@127.0.0.1:54329/cinkbot`,
      "BETTER_AUTH_URL=http://127.0.0.1:5174",
      `BETTER_AUTH_SECRET=${randomBytes(48).toString("hex")}`,
      ...localStorage(),
      ...localMail,
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 }
  );
} else {
  // Upgrade earlier local setups without overriding a configured bucket or rotating credentials.
  const keys = Object.keys(parseEnv(readFileSync(".env", "utf8")));
  if (!keys.some((key) => key.startsWith("S3_"))) {
    appendFileSync(".env", ["", ...localStorage(), ""].join("\n"));
  }
  if (!keys.some((key) => /^(SMTP_|INVOICE_MAIL_FROM$|NOTIFICATION_MAIL_)/.test(key))) {
    appendFileSync(".env", ["", ...localMail, ""].join("\n"));
  }
}
