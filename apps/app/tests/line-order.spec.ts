import { expect, test, type Page } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.71" } });

async function openEditor(page: Page) {
  await prepareInvoiceProfile(page);
  await page.getByRole("link", { name: "Nová faktura" }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const handle = (index: number) => button("Přesunout položku " + index);
  const name = (index: number) => page.getByLabel("Popis položky " + index, { exact: true });
  await name(1).fill("Návrh");
  await expect(handle(1)).toHaveCount(0);
  await button("Přidat položku").click();
  await name(2).fill("Výroba");
  await button("Přidat položku").click();
  await name(3).fill("Doprava");
  return { button, handle, name };
}

test("dragging an invoice line keeps edits with it and only saves the new order on request", async ({
  page,
}) => {
  const { button, handle, name } = await openEditor(page);
  await button("Přidat podrobnosti k položce 1").click();
  const description = page.getByLabel("Podrobnosti položky 1");
  const price = page.getByLabel("Cena za jednotku 1");
  await expect(description).toBeFocused();
  await description.fill("První varianta");
  await price.click();
  await expect(price).toBeFocused();
  await price.fill("12,");
  await price.blur();
  await expect(description).toHaveValue("První varianta");
  await expect(price).toHaveValue("12,");
  await handle(2).evaluate((element) => element.scrollIntoView({ block: "center" }));
  async function drag(cancel: boolean) {
    const from = (await handle(1).boundingBox())!;
    const x = from.x + from.width / 2;
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    const to = (await handle(3).boundingBox())!;
    await page.mouse.move(x, from.y + from.height / 2 + 10, { steps: 3 });
    await expect(page.locator('[data-dnd-dragging="true"]')).toBeVisible();
    await page.mouse.move(x, to.y + to.height / 2, { steps: 15 });
    await expect.poll(async () => (await handle(3).boundingBox())?.y).toBeLessThan(to.y - 20);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator("[data-dnd-placeholder]")).toHaveCount(0);
  }
  await drag(true);
  await expect(name(1)).toHaveValue("Návrh");
  await drag(false);
  await expect(name(1)).toHaveValue("Výroba");
  await expect(name(2)).toHaveValue("Doprava");
  await expect(name(3)).toHaveValue("Návrh");
  await expect(page.getByLabel("Podrobnosti položky 3")).toHaveValue("První varianta");
  await expect(page.getByLabel("Cena za jednotku 3")).toHaveValue("12,");
  await expect(button("Posunout nahoru")).toHaveCount(0);
  await page.getByLabel("Cena za jednotku 3").fill("12,50");
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  await page.reload();
  await expectTools(page, true);
  await expect(name(3)).toHaveValue("Návrh");
  await expect(page.getByLabel("Cena za jednotku 3")).toHaveValue("12,50");
  await handle(3).press("ArrowUp");
  await expect(handle(2)).toBeFocused();
  await expect(name(2)).toHaveValue("Návrh");
  await expect(button("Uložit koncept")).toBeEnabled();
  await page.keyboard.press("ArrowDown");
  await expect(name(3)).toHaveValue("Návrh");
  await expect(button("Uložit koncept")).toBeDisabled();
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true, extraHTTPHeaders: { "x-test-client": "127.0.0.133" } });

  test("a tap offers single-step moves without dragging on narrow screens", async ({ page }) => {
    const { button, handle, name } = await openEditor(page);
    await page.setViewportSize({ width: 320, height: 800 });
    await handle(2).evaluate((element) => element.scrollIntoView({ block: "center" }));
    await handle(1).tap();
    await expect(button("Posunout nahoru")).toBeDisabled();
    await button("Posunout dolů").tap();
    await expect(button("Posunout dolů")).toHaveCount(0);
    await expect(name(1)).toHaveValue("Výroba");
    await expect(name(2)).toHaveValue("Návrh");
    await handle(3).tap();
    await expect(button("Posunout dolů")).toBeDisabled();
    await button("Posunout nahoru").tap();
    await expect(name(2)).toHaveValue("Doprava");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});
