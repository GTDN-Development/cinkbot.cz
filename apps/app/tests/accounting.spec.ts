import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord, renumberPreview } from "@cinkbot/core/invoice";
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
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveCount(1);
  await expect(dialog.getByRole("status")).toContainText("1 faktura");
  await expect(dialog).toContainText("Nová adresa 42");
  await button("Náhled změn").click();
  await expect(dialog).toContainText("Příkladná 7");
  await expect(dialog).toContainText("Nová adresa 42");
  const choice = dialog.getByRole("checkbox", { name: "Opravit fakturu " + issued.number });
  await expect(choice).toBeChecked();
  await choice.uncheck();
  await expect(button("Potvrdit opravy (0)")).toBeDisabled();
  await choice.check();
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
  await button("Všechny faktury za minulý měsíc").click();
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

  const number = "HIST-2025/001";
  const changes = [{ id, number }];
  const { approval } = renumberPreview.parse(
    await invoke(page, "preview_invoice_renumbering", { changes })
  );
  await invoke(page, "apply_invoice_renumbering", { changes, approval });
  await page.goto(path + "/faktury");
  await expectTools(page, true);
  await button("Exportovat faktury").click();
  await expect(dialog).toContainText(issued.number + " → " + number);
  await expect(dialog).toContainText("Verze 1 → 3");
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("owner corrects one historical supplier by number and tag on a phone without changing the saved profile", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
  );
  const second = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id: randomUUID(),
      version: 0,
      requestId: randomUUID(),
      invoice,
    })
  );
  await invoke(page, "update_invoice_tags", {
    ids: [id, second.id],
    add: [{ name: "Archivace", color: "#f97316" }],
  });
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.setViewportSize({ width: 360, height: 740 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await button("Hromadná oprava faktur").click();
  await button("Další možnosti").click();
  await expect(dialog.getByRole("checkbox", { name: "Ulice a číslo" })).toHaveAccessibleDescription(
    "Příkladná 7"
  );
  await dialog.getByLabel("Číslo faktury").fill(issued.number!);
  await dialog.getByRole("button", { name: /Filtrovat podle štítku/ }).click();
  const picker = page.getByRole("dialog", { name: "Filtr štítků" });
  await picker.getByRole("button", { name: "Archivace", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(dialog.getByRole("button", { name: /Filtrovat podle štítku/ })).toHaveText(
    "Archivace"
  );
  await dialog.getByRole("combobox", { name: "Údaje dodavatele" }).selectOption("custom");
  await dialog.getByRole("checkbox", { name: "IČO" }).check();
  const ico = dialog.getByRole("textbox", { name: "IČO" });
  await ico.fill("123");
  await expect(button("Náhled změn")).toBeDisabled();
  await expect(ico).toHaveAccessibleDescription("IČO musí mít 8 číslic.");
  await ico.fill("01234567");
  await dialog.getByRole("checkbox", { name: "Název" }).check();
  await dialog.getByRole("textbox", { name: "Název" }).fill("Jan Novák");
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button("Náhled změn").click();
  const choice = dialog.getByRole("checkbox", { name: "Opravit fakturu " + issued.number });
  await expect(choice).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /Opravit fakturu/ })).toHaveCount(1);
  await expect(dialog).toContainText("01234567");
  await expect(dialog).toContainText("Jan Novák");
  await button("Zpět").click();
  await expect(ico).toHaveValue("01234567");
  await button("Náhled změn").click();
  await choice.check();
  await button("Potvrdit opravy (1)").click();
  await expect(dialog).toContainText("Opravené faktury (1)");
  await button("Hotovo").click();
  await page.reload();
  await expectTools(page, true);
  await expect(page.getByLabel("IČO", { exact: true })).toHaveValue("12345678");
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: {
      version: 2,
      number: issued.number,
      supplier: { fields: { ico: "01234567", name: "Jan Novák" } },
    },
  });
  expect(await invoke(page, "read_invoice", { id: second.id })).toMatchObject({ invoice: second });

  // The invoice action starts with the saved historical details, not the current company.
  await page.goto(path + "/faktury/" + id);
  await expectTools(page, true);
  await page.getByRole("link", { name: "Opravit údaje dodavatele" }).click();
  await expect(page).toHaveURL(path + "/nastaveni/fakturacni-udaje");
  await expect(dialog).toContainText("Faktura " + issued.number);
  await expect(dialog.getByLabel("Číslo faktury")).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(button("Náhled změn")).toBeDisabled();
  await expect(ico).toHaveValue("01234567");
  await ico.fill("01234568");
  // The number may have been reassigned while this correction form was open.
  await expectTools(page, true);
  const changes = [
    { id, number: second.number },
    { id: second.id, number: issued.number },
  ];
  const { approval } = renumberPreview.parse(
    await invoke(page, "preview_invoice_renumbering", { changes })
  );
  expect(await invoke(page, "apply_invoice_renumbering", { changes, approval })).toEqual({
    updated: 2,
  });
  await button("Náhled změn").click();
  await expect(dialog.getByRole("alert")).toContainText("Číslo faktury se mezitím změnilo");
  await expect(button("Potvrdit opravu")).toHaveCount(0);
  await button("Načíst fakturu znovu").click();
  await expect(dialog).toContainText("Faktura " + second.number);
  await expect(ico).toHaveValue("01234568");
  await button("Náhled změn").click();
  await expect(dialog).toContainText("01234567");
  await expect(dialog).toContainText("01234568");
  await button("Potvrdit opravu").click();
  await dialog.getByRole("link", { name: "Zpět na fakturu" }).click();
  await expect(page).toHaveURL(path + "/faktury/" + id);
  await expect(page.getByText("01234568", { exact: false }).first()).toBeVisible();
  expect(await invoke(page, "read_invoice", { id: second.id })).toMatchObject({
    invoice: { number: issued.number, supplier: second.supplier },
  });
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

test.describe("account restoration", () => {
  test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.193" } });
  test("owner restores a historical bank account only on a fully paid invoice", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const { path, id, invoice, bankAccount } = await prepareInvoiceProfile(page);
    const issue = async (id: string) =>
      invoiceRecord.parse(
        await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
      );
    const paid = await issue(id);
    const unpaid = await issue(randomUUID());
    await invoke(page, "record_invoice_payment", {
      id,
      version: paid.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: paid.totals.grossHalere,
      paidOn: paid.issueDate,
      method: "bank",
    });
    await page.goto(path + "/nastaveni/fakturacni-udaje");
    await expectTools(page, true);
    await page.setViewportSize({ width: 360, height: 740 });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await button("Hromadná oprava faktur").click();
    await button("Další možnosti").click();
    await dialog.getByRole("combobox", { name: "Údaje dodavatele" }).selectOption("account");
    const account = dialog.getByLabel("Číslo účtu na původní faktuře");
    await expect(account).toHaveValue("");
    await account.fill("123458/0710");
    await expect(button("Náhled změn")).toBeDisabled();
    const original = "19-2000145399/0800";
    await account.fill(original);
    await button("Náhled změn").click();
    await expect(dialog).toContainText("platební QR kód");
    await expect(dialog).toContainText(bankAccount);
    await expect(dialog).toContainText(original);
    await expect(
      dialog.getByRole("checkbox", { name: "Opravit fakturu " + unpaid.number })
    ).toBeDisabled();
    await expect(button("Potvrdit opravy (0)")).toBeDisabled();
    await dialog.getByRole("checkbox", { name: "Opravit fakturu " + paid.number }).check();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await button("Potvrdit opravy (1)").click();
    await expect(dialog).toContainText("Opravené faktury (1)");
    await button("Hotovo").click();
    expect(await invoke(page, "read_invoice", { id })).toMatchObject({
      invoice: {
        version: 2,
        bankAccountOverride: null,
        supplier: { fields: { bankAccount: original } },
      },
      settlement: { status: "paid" },
    });
    expect(await invoke(page, "read_invoice", { id: unpaid.id })).toMatchObject({
      invoice: { version: 1, supplier: { fields: { bankAccount } } },
    });
  });
});
