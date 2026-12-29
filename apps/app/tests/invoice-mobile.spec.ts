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

async function expectSingleLine(control: Locator) {
  await expect(control).toBeVisible();
  const lines = await control.evaluate(async (element) => {
    await document.fonts.ready;
    const range = document.createRange();
    range.selectNodeContents(element);
    return Array.from(range.getClientRects()).filter((rect) => rect.width > 0).length;
  });
  expect(lines).toBe(1);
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
  const delivery = page.getByRole("switch", { name: "Odesílat PDF e-mailem" });
  await expect(delivery).toBeChecked();
  await page.getByLabel("Čas odeslání").fill("00:00");
  await expectActionRow(button("Náhled PDF"), button("Vystavit a odeslat PDF"));
  await expect(actions).toBeInViewport({ ratio: 1 });
  await expect(actions).toContainText("První PDF odešleme hned.");
  await page.addStyleTag({ content: "html { font-size: 125% !important }" });
  await expectActionRow(button("Náhled PDF"), button("Vystavit a odeslat PDF"));
  await expectSingleLine(button("Vystavit a odeslat PDF"));
  await delivery.tap();
  await expect(actions).toContainText("Fakturu vystavíme hned bez odeslání.");
  await expectActionRow(button("Náhled PDF"), button("Vytvořit pravidelnou fakturu"));
  await expectSingleLine(button("Vytvořit pravidelnou fakturu"));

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

test("VAT line labels and full amounts fit enlarged text without moving the price field", async ({
  page,
}) => {
  const { path } = await prepareInvoiceProfile(page);
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.getByRole("radio", { name: "Plátce DPH", exact: true }).click();
  await page.getByLabel("DIČ", { exact: true }).fill("CZ12345678");
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");

  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(path + "/faktury/nova");
  await expectTools(page, true);
  const items = page.getByRole("group", { name: "Položky", exact: true });
  const price = items.getByLabel("Cena za jednotku 1");
  const actions = page.locator("[data-invoice-actions]");
  await items.getByLabel("Popis položky 1").fill("Oprava");
  await items.getByLabel("Počet 1").fill("3,125");
  await items.getByLabel("Jednotka 1").fill("balení");
  await price.fill("84356,75");
  await expect(items).toContainText("263 614,84 Kč");
  await expect(actions).toContainText("318 973,96 Kč");
  const priceWidth = await price.evaluate((el) => el.clientWidth);
  await price.fill("999999999999,99");
  expect(await price.evaluate((el) => el.clientWidth)).toBe(priceWidth);
  await price.blur();
  expect(await price.evaluate((el) => el.clientWidth)).toBe(priceWidth);
  await expect(items).toContainText("3 124 999 999 999,97 Kč");
  await expect(actions).toContainText("3 781 249 999 999,96 Kč");

  await page.addStyleTag({ content: "html { font-size: 125% !important }" });
  for (const width of [320, 390, 414]) {
    await page.setViewportSize({ width, height: 740 });
    await expectActionRow(items.getByLabel("Počet 1"), items.getByLabel("Jednotka 1"));
    for (const text of ["Počet", "Jednotka"]) {
      await expectSingleLine(items.getByText(text, { exact: true }).filter({ visible: true }));
    }
    expect(await price.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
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
