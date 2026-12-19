import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

if (!existsSync(".env")) {
  const password = randomBytes(24).toString("hex");
  writeFileSync(
    ".env",
    [
      `POSTGRES_PASSWORD=${password}`,
      `DATABASE_URL=postgresql://cinkbot:${password}@127.0.0.1:54329/cinkbot`,
      "BETTER_AUTH_URL=http://127.0.0.1:5174",
      `BETTER_AUTH_SECRET=${randomBytes(48).toString("hex")}`,
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 }
  );
}
