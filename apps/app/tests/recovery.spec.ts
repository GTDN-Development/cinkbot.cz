import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { register, verificationCode, verifyEmail } from "./auth.ts";
import { messagesFor } from "./mailpit.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.23" } });

async function signUp(page: Page, email: string, password: string) {
  await page.goto("/registrace");
  await page.getByLabel("Jméno a příjmení").fill("Test ověření");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Heslo").fill(password);
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
  await expect(page).toHaveURL(/\/overeni-emailu$/);
}

async function logIn(page: Page, email: string, password: string) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Heslo", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
}

test("unverified users resume sign-in with a new code, including on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  await signUp(page, email, password);
  const old = await verificationCode(page, email);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  // A wrapped inline link can have a bounding box whose center misses both lines.
  for (const name of ["Přihlaste se", "obnovte heslo"]) {
    const link = page.getByRole("link", { name, exact: true });
    await link.scrollIntoViewIfNeeded();
    const reachable = await link.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return (
        height >= 40 && node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      );
    });
    expect(reachable).toBe(true);
  }
  await page.getByRole("link", { name: "Přihlaste se", exact: true }).click();
  await logIn(page, email, password);
  await expect(page).toHaveURL(/\/overeni-emailu$/);
  await expect.poll(async () => (await messagesFor(page.request, email)).length).toBe(2);
  await page.getByRole("button", { name: "Poslat nový kód" }).click();
  await expect(page.getByRole("status")).toContainText("nejnovější kód");
  await expect.poll(async () => (await messagesFor(page.request, email)).length).toBe(3);
  const latest = await verificationCode(page, email);
  const wrong = old !== latest ? old : latest === "000000" ? "000001" : "000000";
  const field = page.getByLabel("Ověřovací kód");
  await expect(field).toHaveAttribute("autocomplete", "one-time-code");
  await field.pressSequentially("12x");
  await expect(field).toHaveValue("12");
  await page.keyboard.insertText("x");
  await expect(field).toHaveValue("12");
  await field.fill("");
  await field.evaluate((input, code) => {
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    // Firefox creates its own DataTransfer for a synthetic clipboard event.
    paste.clipboardData!.setData("text/plain", code.slice(0, 3) + " " + code.slice(3));
    input.dispatchEvent(paste);
  }, wrong);
  await expect(field).toHaveValue(wrong);
  await page.getByRole("button", { name: "Ověřit e-mail" }).click();
  await expect(page.getByText(/Kód není správný/)).toBeVisible();
  await verifyEmail(page, email);
  await expect(page).toHaveURL(/\/novy-profil$/);
});

test("resetting a forgotten password ends the original session and requires the new password", async ({
  page,
  browser,
}) => {
  const email = randomUUID() + "@example.test";
  await page.goto("/registrace");
  const password = await register(page, "Test hesla", email);
  await expect(page).toHaveURL(/\/novy-profil$/);
  const recovery = await browser.newPage({ viewport: { width: 360, height: 740 } });
  try {
    await recovery.goto("/");
    await recovery.getByRole("link", { name: "Zapomněli jste heslo?" }).click();
    await expect(recovery.getByRole("heading", { name: "Zapomenuté heslo" })).toBeVisible();
    await recovery.getByLabel("E-mail").fill(email);
    await recovery.getByRole("button", { name: "Poslat kód" }).click();
    await expect(recovery).toHaveURL(/\/obnova-hesla$/);
    await expect.poll(async () => (await messagesFor(page.request, email)).length).toBe(2);
    const messages = await messagesFor(page.request, email);
    const mails = await Promise.all(
      messages.map(async ({ url }) => (await page.request.get(url)).json())
    );
    for (const mail of mails) {
      expect(mail).toMatchObject({
        From: { Address: "notifications@example.test" },
        ReplyTo: [{ Address: "info@example.test" }],
      });
    }
    const { Text } = mails.find((mail) => mail.Subject === "Obnovení hesla v Cinkbotu")!;
    const code = /^(\d{6})$/m.exec(Text)![1]!;
    const changed = randomUUID();
    await recovery.getByLabel("Ověřovací kód").fill(code);
    await recovery.getByLabel("Nové heslo", { exact: true }).fill(changed);
    await recovery.getByRole("button", { name: "Uložit nové heslo" }).click();
    await expect(recovery.getByRole("status")).toContainText("Heslo bylo změněno");
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Přihlášení" })).toBeVisible();
    await logIn(recovery, email, password);
    await expect(recovery.getByRole("alert")).toContainText("E-mail nebo heslo nesouhlasí");
    await logIn(recovery, email, changed);
    await expect(recovery).toHaveURL(/\/novy-profil$/);
  } finally {
    await recovery.close();
  }
});

test("reset for an unknown address uses the same screen without sending mail", async ({ page }) => {
  const email = randomUUID() + "@example.test";
  await page.goto("/zapomenute-heslo?next=https://example.org");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Poslat kód" }).click();
  await expect(page).toHaveURL(/\/obnova-hesla$/);
  await expect(page.getByLabel("Ověřovací kód")).toBeVisible();
  expect(await messagesFor(page.request, email)).toEqual([]);
});

test("duplicate registration cannot activate an existing account or replace its password", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.24" });
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  await signUp(page, email, password);
  const original = await verificationCode(page, email);
  await signUp(page, email, randomUUID());
  await page.getByLabel("Ověřovací kód").fill(original);
  await page.getByRole("button", { name: "Ověřit e-mail" }).click();
  await expect(page.getByText(/Kód není správný/)).toBeVisible();
  expect(await messagesFor(page.request, email)).toHaveLength(1);
  await page.goto("/");
  await logIn(page, email, password);
  await expect(page).toHaveURL(/\/overeni-emailu$/);
});
