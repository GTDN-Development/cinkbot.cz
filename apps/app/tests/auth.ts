import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { messagesFor } from "./mailpit.ts";

export async function verificationCode(page: Page, email: string, mailbox?: string) {
  const subject = "Ověření e-mailové adresy v Cinkbotu";
  let url = "";
  await expect
    .poll(
      async () => {
        const messages = await messagesFor(page.request, email, mailbox);
        url = messages.find((mail) => mail.subject === subject)?.url ?? "";
        return url;
      },
      { message: "Waiting for verification email for " + email, timeout: 10_000 }
    )
    .toBeTruthy();
  const response = await page.request.get(url, { failOnStatusCode: true });
  const { Text }: { Text: string } = await response.json();
  const code = /^(\d{6})$/m.exec(Text)?.[1];
  if (!code) throw new Error("Missing six-digit verification code for " + email);
  return code;
}

export async function verifyEmail(page: Page, email: string, mailbox?: string) {
  const input = page.getByLabel("Ověřovací kód", { exact: true });
  await expect(input).toBeVisible();
  await input.fill(await verificationCode(page, email, mailbox));
  await page.getByRole("button", { name: "Ověřit e-mail", exact: true }).click();
}

export async function register(page: Page, name: string, email: string, mailbox?: string) {
  const password = randomUUID();
  await page.getByLabel("Jméno a příjmení").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Heslo").fill(password);
  await page.getByRole("button", { name: "Vytvořit účet", exact: true }).click();
  await verifyEmail(page, email, mailbox);
  return password;
}
