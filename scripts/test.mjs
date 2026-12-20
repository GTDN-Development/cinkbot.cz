import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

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
try {
  const port = docker("port", container, "5432/tcp").split(":").at(-1);
  const env = {
    ...process.env,
    DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
    CINKBOT_TEST_DB: "1",
    BETTER_AUTH_URL: "http://127.0.0.1:5184",
    BETTER_AUTH_SECRET: randomBytes(48).toString("hex"),
  };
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
    renderer = docker(
      "run",
      "--rm",
      "-d",
      "-p",
      "127.0.0.1::3000",
      "gotenberg/gotenberg:9.13.1-chromium",
      "gotenberg",
      "--chromium-disable-javascript"
    );
    env.GOTENBERG_URL =
      "http://127.0.0.1:" + docker("port", renderer, "3000/tcp").split(":").at(-1);
    for (let attempt = 0; ; attempt++) {
      const health = await fetch(env.GOTENBERG_URL + "/health", {
        signal: AbortSignal.timeout(2000),
      }).catch(() => null);
      if (health?.ok) break;
      if (attempt === 30) throw new Error("Gotenberg did not start.");
      await sleep(500);
    }
  }
  const task = browser
    ? ["@cinkbot/app", "test:browser"]
    : ["@cinkbot/core", "--filter", "@cinkbot/documents", "test"];
  execFileSync(process.execPath, ["packages/db/scripts/migrate.ts"], { env, stdio: "inherit" });
  const result = spawnSync("pnpm", ["--filter", ...task], { env, stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  docker("rm", "-f", container, ...(renderer ? [renderer] : []));
}
