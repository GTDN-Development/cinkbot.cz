import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";

export async function register(page: Page, name: string, email: string) {
  const password = randomUUID();
  await page.getByLabel("Jméno a příjmení").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Heslo").fill(password);
  await page.getByRole("button", { name: "Vytvořit účet", exact: true }).click();
  return password;
}
