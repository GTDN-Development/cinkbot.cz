import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.87" } });

test("reviews a short transfer in place and applies the exact remainder once", async ({ page }) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: { ...invoice, items: [{ ...invoice.items[0], quantity: "1", priceHalere: 960000 }] },
    })
  );
  const payments = () => invoke(page, "list_invoice_payments", { id });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const add = button("Přidat testovací platbu");
  await expect(
    page.getByRole("navigation", { name: "Faktury", exact: true }).getByRole("link")
  ).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Párování plateb" })).toHaveCount(0);
  await button("Hledat v aplikaci").click();
  await dialog.getByRole("searchbox").fill("parovani");
  await dialog.getByRole("link", { name: "Historie plateb" }).click();
  await expect(page).toHaveURL(path + "/faktury/parovani");
  await add.click();
  await button("Předvyplnit z faktury").click();
  await dialog.getByRole("button", { name: /Šicí dílna/ }).click();
  await expect(page.getByLabel("Variabilní symbol")).toHaveValue(issued.variableSymbol!);
  await expect(page.getByLabel("Částka v Kč")).toHaveValue("9600");
  await page.getByLabel("Částka v Kč").fill("9000");
  await button("Přidat platbu").click();
  await expect(dialog).toBeHidden();
  const rows = page.locator("main li");
  await expect(rows).toContainText(/Očekáváno 9\s*600\s*Kč · Chybělo 600\s*Kč/);
  expect(await payments()).toMatchObject({ items: [], settlement: { outstandingHalere: 960000 } });
  await page.setViewportSize({ width: 375, height: 720 });
  await expect(page.getByRole("heading", { name: "Historie plateb" })).toBeInViewport({ ratio: 1 });
  await button("Zkontrolovat").click();
  await expect(dialog).toContainText("Stejný VS a účet");
  await expect(dialog.getByRole("searchbox")).not.toBeFocused();
  await button("Hledat ve všech neuhrazených").click();
  await expect(dialog.getByRole("button", { name: /Šicí dílna/ })).toBeVisible();
  await button("Zpět k návrhům").click();
  await expect(dialog).toContainText("Stejný VS a účet");
  await dialog.getByRole("button", { name: /Šicí dílna/ }).click();
  const documentLink = dialog.getByRole("link", { name: /Otevřít fakturu na nové kartě/ });
  await expect(documentLink).toHaveAttribute("href", path + "/faktury/" + issued.id);
  await expect(documentLink).toHaveAttribute("target", "_blank");
  await expect(dialog).toContainText(/zbude doplatit 600\s*Kč/);
  await button("Spárovat").click();
  await expect(dialog).toBeHidden();
  await expect(rows).toContainText("Spárováno ručně");
  expect(await payments()).toMatchObject({
    settlement: { status: "partial", outstandingHalere: 60000 },
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    await add.click();
    await page.getByLabel("ID transakce").fill("test-doplatek");
    await page.getByLabel("Variabilní symbol").fill(issued.variableSymbol!);
    await page.getByLabel("Částka v Kč").fill("600");
    await button("Přidat platbu").click();
    await expect(dialog).toBeHidden();
    await expect(rows).toHaveCount(2);
  }
  await expect(rows.first()).toContainText("Automaticky");
  const history = await payments();
  expect(history).toMatchObject({ settlement: { status: "paid", paymentVersion: 2 } });
  expect(JSON.stringify(history)).not.toContain("test-doplatek");
  await add.click();
  await page.getByLabel("Částka v Kč").fill("10,50");
  await button("Přidat platbu").click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole("navigation", { name: "Stav platby" })
    .getByRole("link", { name: /Ke kontrole/ })
    .click();
  await expect(rows).toHaveCount(1);
  await button("Zkontrolovat").click();
  await button("Vyřadit").click();
  await expect(dialog.getByRole("heading", { name: "Vyřadit platbu?" })).toBeFocused();
  await expect(dialog).toHaveCSS("bottom", "0px");
  await button("Zpět").click();
  await expect(button("Vyřadit")).toBeVisible();
  await button("Vyřadit").click();
  await button("Vyřadit platbu").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Žádné platby ke kontrole")).toBeVisible();
  expect(await payments()).toEqual(history);
});

test("confirms a surplus explicitly and shows a reversed payment in the bank history", async ({
  page,
}) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice,
    })
  );
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(path + "/faktury/parovani");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Přidat testovací platbu").click();
  await page.getByLabel("Variabilní symbol").fill(issued.variableSymbol!);
  await page.getByLabel("Částka v Kč").fill("151,02");
  await button("Přidat platbu").click();
  await button("Zkontrolovat").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Šicí dílna/ })
    .click();
  await expect(page.getByRole("dialog")).toContainText(/Vznikne přeplatek 1\s*Kč/);
  await button("Spárovat s přeplatkem").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const history = await invoke(page, "list_invoice_payments", { id });
  expect(history).toMatchObject({ settlement: { status: "overpaid", overpaidHalere: 100 } });
  const paymentId = (history as { items: { id: string }[] }).items[0].id;
  await invoke(page, "reverse_invoice_payment", {
    id,
    version: issued.version,
    paymentVersion: 1,
    paymentId,
    requestId: randomUUID(),
  });
  await page
    .getByRole("navigation", { name: "Stav platby" })
    .getByRole("link", { name: "Zrušené" })
    .click();
  await expect(page.locator("main li")).toContainText("Úhrada zrušena");
  await button("Vrátit ke kontrole").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("už je zrušená");
  await dialog.getByRole("button", { name: "Vrátit ke kontrole" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(path + "/faktury/parovani?status=pending");
  await expect(button("Zkontrolovat")).toBeVisible();
  expect(await invoke(page, "list_invoice_payments", { id })).toMatchObject({
    settlement: { status: "unpaid", paymentVersion: 2 },
  });
});

test("previews a bank message on mobile without disclosing the balance or booking a payment", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice, bankAccount } = await prepareInvoiceProfile(
    page,
    undefined,
    "123457/3030"
  );
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
  );
  const booked = invoice.issueDate.split("-").reverse().join(".");
  const body = `zůstatek na účtu Zkušební číslo ${bankAccount} se zvýšil o částku 150,02 CZK. Dostupný zůstatek k ${booked} v 14:29 je 87 654,32 CZK.
Příchozí úhrada z účtu TAJNY-PLATCE číslo 543218/2010
Částka: 150,02 CZK
Datum zaúčtování: ${booked}
Variabilní symbol: ${issued.variableSymbol}
Zpráva pro příjemce: SOUKROMA-POZNAMKA
Kód transakce: 820000000012`;
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(path + "/faktury/parovani");
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const input = dialog.getByLabel("Text e-mailu z banky");
  await button("Náhled avíza").click();
  const requests: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "POST") return;
    // SvelteKit wraps the serialized command argument in a base64url JSON field.
    const data = req.postDataJSON();
    requests.push(
      data?.payload ? Buffer.from(data.payload, "base64url").toString() : (req.postData() ?? "")
    );
  });
  await input.fill("Neznámé avízo");
  await button("Načíst avízo").click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await input.fill(body);
  await button("Načíst avízo").click();
  await expect(dialog).toContainText("Air Bank");
  const toggle = dialog.getByRole("switch", { name: "Zobrazit zůstatek z avíza" });
  await expect(toggle).not.toBeChecked();
  await expect(dialog).not.toContainText(/87\s*654/);
  await toggle.click();
  await expect(dialog).toContainText(/87\s*654,32\s*Kč/);
  await expect(dialog).toContainText("14:29");
  expect(requests).toHaveLength(0);
  await page.setViewportSize({ width: 320, height: 560 });
  await button("Porovnat s fakturami").click();
  await expect(dialog.getByRole("status")).toContainText(issued.number!);
  await expect(dialog.getByRole("status")).toContainText("souhlasí");
  await expect(dialog.getByRole("status")).toBeInViewport({ ratio: 1 });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain("820000000012");
  expect(requests[0]).not.toMatch(/SOUKROMA|TAJNY|543218|654,32|8765432|balance/i);
  await expect(button("Hotovo")).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Jiné avízo").click();
  await expect(input).toHaveValue("");
  await input.fill(body.replace("543218/2010", bankAccount));
  await button("Načíst avízo").click();
  await expect(dialog).toContainText("Převod mezi vlastními účty");
  await expect(button("Porovnat s fakturami")).toHaveCount(0);
  expect(requests).toHaveLength(1);
  await button("Jiné avízo").click();
  await button("Denní zůstatek").click();
  await expect(toggle).not.toBeChecked();
  await expect(button("Porovnat s fakturami")).toHaveCount(0);
  await button("Hotovo").click();
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 820 });
  await button("Náhled avíza").click();
  await expect(input).toHaveValue("");
  await button("Fio banka").click();
  await button("Porovnat s fakturami").click();
  await expect(dialog.getByRole("status")).toContainText("není v tomto profilu");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("main li")).toHaveCount(0);
  expect(await invoke(page, "list_invoice_payments", { id })).toMatchObject({
    items: [],
    settlement: { outstandingHalere: 15002, paymentVersion: 0 },
  });
});

test("reverses an automatic assignment only on confirmation and reassigns it from the bell", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.176" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issue = async (invoiceId: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: invoiceId,
        version: 0,
        requestId: randomUUID(),
        invoice,
      })
    );
  const first = await issue(id);
  const next = await issue(randomUUID());
  const payments = (id: string) => invoke(page, "list_invoice_payments", { id });
  await page.setViewportSize({ width: 320, height: 645 });
  await page.goto(path + "/nastaveni/banka");
  await page.getByRole("link", { name: "Historie plateb", exact: true }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await button("Přidat testovací platbu").click();
  await page.getByLabel("Variabilní symbol").fill(first.variableSymbol!);
  await page.getByLabel("Částka v Kč").fill("150,02");
  await button("Přidat platbu").click();
  await expect(dialog).toBeHidden();
  const original = await payments(id);
  expect(original).toMatchObject({ settlement: { status: "paid" } });
  const undo = button("Zrušit spárování");
  await undo.click();
  await expect(dialog).toContainText(first.number!);
  await expect(dialog).toContainText("Peníze se tím odesílateli nevrátí");
  await expect(dialog).toHaveCSS("bottom", "0px");
  await button("Ponechat").click();
  await expect(dialog).toBeHidden();
  expect(await payments(id)).toEqual(original);
  await undo.click();
  await dialog.getByRole("button", { name: "Zrušit spárování", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(button("Zkontrolovat")).toBeVisible();
  await page.getByRole("link", { name: /^Upozornění/ }).click();
  await button("Vyřešit").click();
  await expect(dialog).toContainText("Původní spárování bylo zrušeno");
  await expect(dialog).toContainText("Stejná částka a účet");
  await dialog.getByRole("button", { name: new RegExp(next.number!) }).click();
  await expect(dialog).toContainText("Údaje platby se neshodují");
  await button("Spárovat").click();
  await expect(dialog).toBeHidden();
  await expect(button("Vyřešit")).toHaveCount(0);
  expect(await payments(id)).toMatchObject({
    items: [{ reversedAt: expect.any(String) }],
    settlement: { status: "unpaid", paymentVersion: 2 },
  });
  expect(await payments(next.id)).toMatchObject({
    settlement: { status: "paid", paymentVersion: 1 },
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
