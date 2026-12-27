import { randomUUID } from "node:crypto";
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
