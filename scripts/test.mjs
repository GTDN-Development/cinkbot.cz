import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

async function waitForService(name, url) {
  for (let attempt = 0; ; attempt++) {
    const health = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (health?.ok) return;
    if (attempt === 30) throw new Error(name + " did not start.");
    await sleep(500);
  }
}

// Separate checkouts may run browser suites concurrently on one host.
const testPort = Number(process.env.CINKBOT_TEST_PORT ?? 5184);
if (!Number.isInteger(testPort) || testPort < 1 || testPort > 65535)
  throw new Error("Invalid CINKBOT_TEST_PORT.");

// Give each run its own disposable PostgreSQL instance, regardless of the developer's .env.
const password = randomBytes(24).toString("hex");
const container = docker(
  "run",
  "--rm",
  "-d",
  "-p",
  "127.0.0.1::5432",
  "-e",
  "POSTGRES_PASSWORD=" + password,
  "postgres:18-alpine"
);
let renderer;
let storage;
let mailbox;
let worker;
try {
  const port = docker("port", container, "5432/tcp").split(":").at(-1);
  const env = {
    ...process.env,
    DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
    CINKBOT_TEST_DB: "1",
    BETTER_AUTH_URL: "http://127.0.0.1:" + testPort,
    CINKBOT_TEST_PORT: String(testPort),
    BETTER_AUTH_SECRET: randomBytes(48).toString("hex"),
  };
  // Keep the disposable stack isolated from the developer's external services.
  delete env.PUBLIC_TURNSTILE_SITE_KEY;
  delete env.TURNSTILE_SECRET_KEY;
  for (const key of Object.keys(env)) {
    if (key.startsWith("S3_") || key.startsWith("SMTP_")) delete env[key];
  }
  env.INVOICE_MAIL_FROM = "invoices@example.test";
  delete env.NOTIFICATION_MAIL_FROM;
  delete env.NOTIFICATION_MAIL_REPLY_TO;
  for (let attempt = 0; ; attempt++) {
    if (
      spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], {
        stdio: "ignore",
      }).status === 0
    )
      break;
    if (attempt === 60) throw new Error("PostgreSQL did not start.");
    await sleep(500);
  }
  const browser = process.argv.includes("--browser");
  if (browser) {
    env.CINKBOT_TEST_TRANSACTIONS = "1";
    env.CINKBOT_BANK_MAIL_DOMAIN = "aviza.example.test";
    env.CINKBOT_MCP_REGISTRATION = "1";
    mailbox = docker(
      "run",
      "--rm",
      "-d",
      "-p",
      "127.0.0.1::1025",
      "-p",
      "127.0.0.1::8025",
      "axllent/mailpit@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721",
      "--smtp-allowed-recipients",
      "@example[.]test$"
    );
    env.SMTP_HOST = "127.0.0.1";
    env.NOTIFICATION_MAIL_FROM = "notifications@example.test";
    env.NOTIFICATION_MAIL_REPLY_TO = "info@example.test";
    env.SMTP_PORT = docker("port", mailbox, "1025/tcp").split(":").at(-1);
    env.TEST_MAILPIT_URL =
      "http://127.0.0.1:" + docker("port", mailbox, "8025/tcp").split(":").at(-1);
    renderer = docker(
      "run",
      "--rm",
      "-d",
      "-p",
      "127.0.0.1::3000",
      "gotenberg/gotenberg:9.13.1-chromium",
      "gotenberg",
      "--chromium-disable-javascript",
      "--chromium-auto-start"
    );
    env.GOTENBERG_URL =
      "http://127.0.0.1:" + docker("port", renderer, "3000/tcp").split(":").at(-1);
    env.S3_ACCESS_KEY_ID = randomBytes(10).toString("hex");
    env.S3_SECRET_ACCESS_KEY = randomBytes(24).toString("hex");
    env.S3_BUCKET = "test-assets";
    env.S3_REGION = "us-east-1";
    env.S3_AUTO_CREATE_BUCKET = "true";
    storage = docker(
      "run",
      "--rm",
      "-d",
      "-p",
      "127.0.0.1::9000",
      "-e",
      "RUSTFS_ACCESS_KEY=" + env.S3_ACCESS_KEY_ID,
      "-e",
      "RUSTFS_SECRET_KEY=" + env.S3_SECRET_ACCESS_KEY,
      "-e",
      "RUSTFS_CONSOLE_ENABLE=false",
      "rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620"
    );
    env.S3_ENDPOINT = "http://127.0.0.1:" + docker("port", storage, "9000/tcp").split(":").at(-1);
    await Promise.all([
      waitForService("Gotenberg", env.GOTENBERG_URL + "/health"),
      waitForService("RustFS", env.S3_ENDPOINT + "/health/ready"),
      waitForService("Mailpit", env.TEST_MAILPIT_URL + "/readyz"),
    ]);
  }
  const task = browser
    ? [
        "@cinkbot/app",
        "test:browser",
        ...process.argv.slice(2).filter((arg) => arg !== "--browser"),
      ]
    : ["@cinkbot/core", "--filter", "@cinkbot/documents", "--filter", "@cinkbot/worker", "test"];
  execFileSync(process.execPath, ["packages/db/scripts/migrate.ts"], { env, stdio: "inherit" });
  if (browser) {
    execFileSync("pnpm", ["--filter", "@cinkbot/worker", "build"], { env, stdio: "inherit" });
    worker = spawn(process.execPath, ["apps/worker/dist/index.js"], { env, stdio: "inherit" });
  }
  const tests = spawn("pnpm", ["--filter", ...task], { env, stdio: "inherit" });
  const [status] = await once(tests, "exit");
  if (worker && (worker.exitCode !== null || worker.signalCode !== null)) {
    throw new Error("The test worker stopped before the browser suite finished.");
  }
  process.exitCode = status ?? 1;
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    worker.kill();
    await once(worker, "exit");
  }
  docker("rm", "-f", ...[container, renderer, storage, mailbox].filter(Boolean));
}
