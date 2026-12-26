import { once } from "node:events";
import { createServer } from "node:net";
import { vi } from "vitest";

// Capture the SMTP envelope as well as the headers Nodemailer actually serializes.
export async function captureSmtp(send: () => Promise<void>) {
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
    vi.stubEnv("INVOICE_MAIL_FROM", "invoices@example.test");
    vi.stubEnv("NOTIFICATION_MAIL_FROM", "notifications@example.test");
    vi.stubEnv("NOTIFICATION_MAIL_REPLY_TO", "support@example.test");
    await send();
    return { commands, message: content.join("\n") };
  } finally {
    vi.unstubAllEnvs();
    server.close();
  }
}
