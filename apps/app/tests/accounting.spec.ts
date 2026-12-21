import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.89" } });

test("owner hands off a period, reviews a billing change and sees the new revision in the next export", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
  );
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(path + "/nastaveni/dane-a-ucetnictvi");
  await expectTools(page, true);
  await page.getByLabel("Způsob evidence").selectOption("flat-tax");
  await page.getByLabel("Pásmo paušální daně").selectOption("2");
  await page.getByLabel("Výchozí formát exportu").selectOption("excel");
  await button("Uložit změny").click();
  await expect(page.getByRole("status")).toHaveText("Uloženo");
  await page.reload();
  await expect(page.getByLabel("Pásmo paušální daně")).toHaveValue("2");
  await page.goto(path + "/faktury");
  await expectTools(page, true);
  await button("Exportovat faktury").click();
  await expect(page.getByLabel("Formát", { exact: true })).toHaveValue("excel");
  const download = page.waitForEvent("download");
  await button("Stáhnout CSV").click();
  expect(await (await download).failure()).toBeNull();

  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.getByLabel("Ulice a číslo").fill("Nová adresa 42");
  await expect(button("Hromadná oprava faktur")).toBeDisabled();
  await button("Uložit fakturační profil").click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.setViewportSize({ width: 360, height: 740 });
  await button("Hromadná oprava faktur").click();
  await page.getByRole("checkbox", { name: "Ulice a číslo" }).check();
  await button("Náhled změn").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Příkladná 7");
  await expect(dialog).toContainText("Nová adresa 42");
  await expect(button("Potvrdit opravy (0)")).toBeDisabled();
  await page.getByRole("checkbox", { name: "Opravit fakturu " + issued.number }).check();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button("Potvrdit opravy (1)").click();
  await expect(dialog).toContainText("Opravené faktury (1)");
  await button("Hotovo").click();
  await expect
    .poll(() => invoke(page, "read_invoice", { id }))
    .toMatchObject({
      invoice: {
        version: 2,
        number: issued.number,
        supplier: { fields: { street: "Nová adresa 42" } },
      },
    });

  await page.goto(path + "/faktury?search=sici&status=unpaid");
  await expectTools(page, true);
  await button("Exportovat faktury").click();
  await expect(dialog).toContainText("Hledaný výraz");
  // A filtered handoff must not consume revisions for the full month.
  const filtered = page.waitForEvent("download");
  await button("Stáhnout CSV").click();
  expect(await (await filtered).failure()).toBeNull();
  await button("Exportovat faktury").click();
  await expect(dialog).toContainText("Hledaný výraz");
  await button("Podklady za minulý měsíc").click();
  await expect(page.getByLabel("Období", { exact: true })).toHaveValue("previousMonth");
  await expect(dialog.getByLabel("Stav faktur")).toHaveValue("issued");
  await expect(dialog).not.toContainText("Hledaný výraz");
  await page.getByLabel("Období", { exact: true }).selectOption("month");
  await expect(dialog).toContainText("Verze 1 → 2");
  await dialog.getByText("Verze 1 → 2").scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(dialog.getByLabel("Formát", { exact: true })).toHaveValue("excel");
  await dialog.getByRole("button", { name: "Zrušit", exact: true }).click();
  await expect(page).toHaveURL(/search=sici&status=unpaid/);
});

test("native accounting form preserves the saved choices and clears a band when switching methods", async ({
  page,
  browser,
  baseURL,
}) => {
  const { path } = await prepareInvoiceProfile(page);
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
    storageState: await page.context().storageState(),
  });
  try {
    const native = await context.newPage();
    await native.goto(path + "/nastaveni/dane-a-ucetnictvi");
    const method = native.getByLabel("Způsob evidence");
    const band = native.getByLabel("Pásmo paušální daně");
    const format = native.getByLabel("Výchozí formát exportu");
    const save = native.getByRole("button", { name: "Uložit změny" });
    await method.selectOption("flat-tax");
    await band.selectOption("3");
    await format.selectOption("isdoc");
    await save.click();
    await expect(native.getByRole("status")).toContainText("Uloženo");
    await expect(method).toHaveValue("flat-tax");
    await expect(band).toHaveValue("3");
    await expect(format).toHaveValue("isdoc");
    await method.selectOption("books");
    await save.click();
    await expect(band).toHaveValue("");
    await page.goto(path + "/nastaveni/dane-a-ucetnictvi");
    await expectTools(page, true);
    await expect(page.getByLabel("Způsob evidence")).toHaveValue("books");
    await expect(page.getByLabel("Pásmo paušální daně")).toHaveCount(0);
    await expect(page.getByLabel("Výchozí formát exportu")).toHaveValue("isdoc");
  } finally {
    await context.close();
  }
});
