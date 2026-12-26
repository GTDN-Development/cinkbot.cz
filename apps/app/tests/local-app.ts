import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { expect } from "@playwright/test";

export const host = "127.0.0.1";

async function localPort() {
  await using listener = createServer();
  listener.listen(0, host);
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return address.port;
}

// Give tests that change the network or auth settings their own app process.
export async function localApp(options: { preload?: string; env?: Record<string, string> } = {}) {
  if (
    process.env.CINKBOT_TEST_DB !== "1" ||
    process.env.SMTP_HOST !== host ||
    new URL(process.env.TEST_MAILPIT_URL!).hostname !== host
  ) {
    throw new Error("Browser tests require the disposable database and local Mailpit");
  }
  const port = await localPort();
  const origin = `http://${host}:${port}`;
  let server: ChildProcess | undefined;
  async function stop() {
    if (server?.kill()) await once(server, "exit");
    server = undefined;
  }
  async function start() {
    const args = options.preload ? ["--import", options.preload] : [];
    server = spawn(process.execPath, [...args, "scripts/server.mjs"], {
      stdio: "inherit",
      env: {
        ...process.env,
        ...options.env,
        HOST: host,
        PORT: String(port),
        ORIGIN: origin,
        BETTER_AUTH_URL: origin,
        ADDRESS_HEADER: "x-test-client",
      },
    });
    try {
      const healthy = async () => (await fetch(origin + "/healthz").catch(() => null))?.ok;
      await expect.poll(healthy, { timeout: 10_000 }).toBe(true);
    } catch (error) {
      await stop();
      throw error;
    }
  }
  await start();
  return { origin, start, stop, [Symbol.asyncDispose]: stop };
}
