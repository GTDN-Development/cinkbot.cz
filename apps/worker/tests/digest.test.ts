import { once } from "node:events";
import { createServer } from "node:net";
import { expect, it, vi } from "vitest";
import { sendDigest } from "../src/digest.ts";

it("delivers a plain-text morning summary only to its member over loopback SMTP", async () => {
  const commands: string[] = [];
  const content: string[] = [];
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 local test\r\n");
    let buffer = "";
    let data = false;
    socket.on("data", (chunk) => {
      buffer += chunk;
      while (buffer.includes("\r\n")) {
        const pos = buffer.indexOf("\r\n");
        const line = buffer.slice(0, pos);
        buffer = buffer.slice(pos + 2);
        if (data && line !== ".") {
          content.push(line);
          continue;
        }
        commands.push(line);
        data = line === "DATA";
        socket.write(data ? "354 continue\r\n" : "250 OK\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test SMTP port");
    vi.stubEnv("SMTP_HOST", "127.0.0.1");
    vi.stubEnv("SMTP_PORT", String(address.port));
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASSWORD", "");
    vi.stubEnv("SMTP_LOCAL_CAPTURE", "false");
    vi.stubEnv("INVOICE_MAIL_FROM", "cinkbot@example.test");
    expect(await sendDigest({ to: "team@example.test", text: "Summary for the owner" })).toBe(
      "sent"
    );
    expect(commands.filter((line) => line.startsWith("RCPT"))).toEqual([
      "RCPT TO:<team@example.test>",
    ]);
    const body = content.join("\n");
    expect(body).toContain("Content-Type: text/plain");
    expect(body).toContain("Summary for the owner");
    expect(body).not.toContain("attachment");
  } finally {
    vi.unstubAllEnvs();
    server.close();
  }
});
