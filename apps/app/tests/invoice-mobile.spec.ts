import { randomUUID } from "node:crypto";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test, type Locator } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ hasTouch: true, extraHTTPHeaders: { "x-test-client": "127.0.0.229" } });

async function expectActionRow(...controls: Locator[]) {
  let top: number | undefined;
  let end = 0;
  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    top ??= box.y;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeCloseTo(top, 0);
    expect(box.x).toBeGreaterThanOrEqual(end);
    expect(await control.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    end = box.x + box.width;
  }
}

test("invoice actions and decimal prices fit a narrow phone", async ({ page }) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  await page.setViewportSize({ width: 320, height: 680 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const actions = page.locator("[data-invoice-actions]");

  await page.goto(path + "/faktury/pravidelne/nova");
  await expectTools(page, true);
  await expectActionRow(button("Náhled PDF"), button("Vytvořit pravidelnou fakturu"));
  await expect(actions).toBeInViewport({ ratio: 1 });
  await expect(actions).toContainText("Uložením ihned vystavíte fakturu.");

  await page.goto(path + "/faktury/" + id);
  await expectTools(page, true);
  await expectActionRow(link("Upravit"), link("Duplikovat"), button("Stornovat"));
  await expectActionRow(button("Stáhnout PDF"), button("Odeslat e-mailem"));
  await link("Duplikovat").tap();
  await expect(page).toHaveURL(path + "/faktury/" + id + "/kopie");
  await expectActionRow(
    page.getByRole("combobox", { name: "Odběratel" }),
    button("Nový odběratel")
  );
  await expectActionRow(button("Přidat položku"), button("Vybrat z ceníku"));
  await expectActionRow(button("Uložit koncept"), button("Vystavit fakturu"));
  const price = page.getByLabel("Cena za jednotku 1");
  await price.fill("84356,75");
  await price.blur();
  expect(await price.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(actions).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.setViewportSize({ width: 844, height: 390 });
  await price.evaluate((field) => field.scrollIntoView({ block: "center" }));
  await expect(page.getByRole("banner")).not.toBeInViewport();
  await expect(price).toBeInViewport({ ratio: 1 });
  await expectActionRow(button("Náhled"), button("Uložit koncept"), button("Vystavit fakturu"));
  expect((await actions.boundingBox())!.height).toBeLessThan(100);
});

test("phone rows open a readable breakdown and preserve an unfinished payment on resize", async ({
  page,
}) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const first = invoice.items[0];
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: {
        ...invoice,
        items: [
          first,
          {
            ...first,
            id: randomUUID(),
            name: "Zakázka".repeat(25),
            description: "Doplňující údaje\nna druhém řádku",
            quantity: "3.125",
            unit: "balení",
            priceHalere: 99999999999999,
          },
        ],
      },
    })
  );
  await page.setViewportSize({ width: 320, height: 720 });
  const row = page.getByRole("list", { name: "Faktury", exact: true }).getByRole("listitem");
  await expect(row.getByRole("link")).toHaveAccessibleName(issued.number + " · Šicí dílna");
  await expect(row).toContainText("3 125 000 000 149,99 Kč");
  await row.tap();
  await expect(page).toHaveURL(path + "/faktury/" + id);
  const lines = page.getByRole("list", { name: "Položky faktury" }).getByRole("listitem");
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText("1,5 hod");
  await expect(lines.first()).toContainText("100,01 Kč");
  await expect(lines.first()).toContainText("150,02 Kč");
  await expect(lines.last()).toContainText("3,125 balení");
  await expect(lines.last()).toContainText("Doplňující údaje na druhém řádku");
  await expect(lines.last()).toContainText("3 124 999 999 999,97 Kč");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  const pay = page.getByRole("button", { name: "Zapsat úhradu" });
  await pay.tap();
  const sheet = page.getByRole("dialog", { name: "Zapsat úhradu" });
  await expect(sheet.getByRole("heading")).toBeFocused();
  await expect(sheet).toBeInViewport({ ratio: 1 });
  const amount = sheet.getByLabel("Přijatá částka");
  await amount.fill("125,50");
  // An iOS-style keyboard can cover the bottom without a layout viewport resize.
  const note = sheet.locator("textarea");
  await note.focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 330 },
      offsetTop: { configurable: true, value: 20 },
    });
    viewport.dispatchEvent(new Event("resize"));
  });
  const save = sheet.getByRole("button", { name: "Uložit úhradu" });
  const submit = await save.boundingBox();
  const field = await note.boundingBox();
  expect(submit!.y + submit!.height).toBeLessThanOrEqual(350);
  expect(field!.y).toBeGreaterThanOrEqual(20);
  expect(field!.y + field!.height).toBeLessThan(submit!.y);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, "height");
    Reflect.deleteProperty(viewport, "offsetTop");
    viewport.dispatchEvent(new Event("resize"));
  });
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(amount).toHaveValue("125,50");
  await expect(save).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(pay).toBeFocused();
  await expect(page.getByRole("table", { name: "Položky faktury" })).toBeVisible();
});
