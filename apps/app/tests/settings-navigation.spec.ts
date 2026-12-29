import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile, recurringInput } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

// Exercise the failed reads with Playwright routing, including in WebKit.
test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.224" } });

test("the VAT preview points to affected schedules and drafts without changing them", async ({
  page,
}) => {
  const business = await prepareInvoiceProfile(page);
  const { path, id, invoice } = business;
  await invoke(page, "save_invoice_draft", { id, version: 0, invoice, requestId: randomUUID() });
  const template = {
    ...recurringInput(business),
    nextDate: Number(invoice.issueDate.slice(0, 4)) + 1 + "-01-01",
  };
  await invoke(page, "save_recurring_invoice", template);
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  const nav = page.getByRole("navigation", { name: "Nastavení" });
  const profile = nav.getByRole("link", { name: "Profil v aplikaci" });
  await profile.click();
  await expect(profile).toHaveAttribute("aria-current", "location");
  await expect(page.locator("#fakturacni-profil")).toBeFocused();
  await expect(page.locator("#fakturacni-profil")).toHaveCSS("outline-style", "none");
  await nav.getByRole("link", { name: "Režim DPH" }).press("Enter");
  await expect(page.locator("#dph")).toBeFocused();
  await expect(page.locator("#dph")).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: "Neplátce DPH", exact: true })).toBeFocused();
  await page.getByRole("radio", { name: "Plátce DPH", exact: true }).click();
  await page.getByLabel("DIČ", { exact: true }).fill("CZ12345678");
  await expect(page.getByText("Pravidelné faktury ke kontrole (1)")).toBeVisible();
  await expect(page.getByText("Koncepty s jiným režimem (1)")).toBeVisible();
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("link", { name: "Otevřít koncepty" })).toHaveAttribute(
    "href",
    path + "/faktury?status=draft"
  );
  await page.getByRole("link", { name: "Zkontrolovat šablony" }).click();
  await expect(page.getByRole("heading", { name: "Ke kontrole" })).toBeVisible();
  await expect(page.locator("time[datetime='" + template.nextDate + "']")).toBeVisible();
  await expect(page.getByText(/Změnilo se plátcovství DPH/)).toBeVisible();
  await page.goto(path + "/faktury/" + id + "/upravit");
  await expectTools(page, true);
  await expect(
    page.getByText(/Na dokladu je „Neplátce DPH“, v profilu „Plátce DPH“/)
  ).toBeVisible();
  await page.getByRole("button", { name: "Ponechat původní" }).click();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 1, supplier: { fields: { vatStatus: "nonpayer" } } },
  });
  await page.goto(path + "/nastaveni/dane-a-ucetnictvi#evidence");
  await expectTools(page, true);
  await page.getByLabel("Způsob evidence").selectOption("flat-tax");
  await page.getByLabel("Pásmo paušální daně").selectOption("1");
  const preview = page.getByRole("region", { name: /Měsíční záloha/ });
  await expect(preview).toContainText("plátcovství DPH");
  await expect(preview).not.toContainText("Kč");
});

test("mobile settings jump straight to the right fields and keep unfinished work within the page", async ({
  page,
}) => {
  const { path } = await prepareInvoiceProfile(page);
  await page.setViewportSize({ width: 360, height: 640 });
  const search = async (term: string) => {
    await page.getByRole("button", { name: "Hledat v aplikaci" }).click();
    const input = page.getByRole("dialog").getByRole("searchbox");
    await input.fill(term);
    await input.press("Enter");
    // The exiting dialog may still intercept a pointer on the sticky switcher.
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  };
  await search("dph");
  await expect(page).toHaveURL(path + "/nastaveni/fakturacni-udaje#dph");
  const payer = page.getByRole("radio", { name: "Plátce DPH", exact: true });
  await expect(payer).toBeInViewport({ ratio: 1 });
  await expect(payer).toHaveAccessibleDescription("Sazby a rekapitulace DPH.");
  const nav = page.getByRole("navigation", { name: "Nastavení" });
  const summary = nav.locator("summary");
  const before = await payer.boundingBox();
  await summary.click();
  const billing = nav.getByRole("link", { name: "Fakturační údaje", exact: true });
  await expect(billing).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(billing).toBeHidden();
  await expect(summary).toBeFocused();
  expect((await payer.boundingBox())?.y).toBeCloseTo(before!.y, 0);
  await page.getByLabel("DIČ (nepovinné)").fill("CZ12345678");
  await summary.click();
  await billing.click();
  await expect(page).toHaveURL(/#dodavatel$/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(billing).toBeHidden();
  await expect(page.getByLabel("IČO", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("DIČ (nepovinné)")).toHaveValue("CZ12345678");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await search("upominka");
  await expect(page).toHaveURL(path + "/nastaveni/faktury#upominky");
  await expect(page.getByLabel("Text upomínky", { exact: true })).toBeInViewport();
  await page.getByLabel("Text upomínky", { exact: true }).fill("Zbývá {částka}.");
  await page.locator("#sablony").getByText("Faktura", { exact: true }).click();
  await expect(page).toHaveURL(/#sablony$/);
  await expect(page.getByLabel("Text e-mailu s fakturou", { exact: true })).toBeVisible();
  await search("upominka");
  await expect(page.getByLabel("Text upomínky", { exact: true })).toHaveValue("Zbývá {částka}.");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await expect(
    page
      .getByRole("radiogroup", { name: "Formát čísla faktury" })
      .getByRole("radio", { name: "Vlastní", exact: true })
  ).toHaveAccessibleDescription(/Např/);
  await nav.locator("summary").click();
  await nav.getByRole("link", { name: "Číslování faktur", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Číslování faktur" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.route(/\/remote\/[^/]+\/searchDirectory(\?|$)/, (route) => route.abort());
  await search("pausalni dan");
  await expect(page).toHaveURL(/dane-a-ucetnictvi#evidence$/);
  await expect(page.getByLabel("Způsob evidence")).toBeInViewport();
  await search("cislovani");
  await expect(page).toHaveURL(/faktury#cislovani$/);
  await expect(page.getByRole("heading", { name: "Číslování faktur" })).toBeInViewport();
  // A shared deep link must also work on the first load, before any manual tab selection.
  await page.goto(path);
  await page.goto(path + "/nastaveni/faktury#upominky");
  await expectTools(page, true);
  await expect(page.getByLabel("Text upomínky", { exact: true })).toBeInViewport();
});

test("tabbing in a narrow form keeps focus clear of the fixed actions", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.225" });
  const { path } = await prepareInvoiceProfile(page);
  await page.setViewportSize({ width: 360, height: 640 });
  const checkFocus = async (selector: string) => {
    const control = page.locator(selector);
    await expect(control).toBeFocused();
    await expect
      .poll(() =>
        control.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
      )
      .toBe(true);
  };
  await page.goto(path + "/nastaveni/faktury");
  await expectTools(page, true);
  await page.getByLabel("Výchozí jednotka").fill("kus");
  await page.keyboard.press("Tab");
  await checkFocus("#defaultIntro");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await page.goto(path + "/faktury/nova");
  await expectTools(page, true);
  await page.locator("#invoice-options summary").focus();
  await page.keyboard.press("Tab");
  await checkFocus("#invoice-intro");
  const price = page.getByLabel("Cena za jednotku 1");
  await price.evaluate((field) => field.scrollIntoView({ block: "center" }));
  await price.fill("700");
  await page.setViewportSize({ width: 360, height: 378 });
  await checkFocus('input[id$="-price"]');
});

test("tax settings keep the band optional and recover from concurrent edits", async ({ page }) => {
  const { path } = await prepareInvoiceProfile(page);
  const accounting = path + "/nastaveni/dane-a-ucetnictvi";
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(accounting);
  await expectTools(page, true);
  const stale = await page.context().newPage();
  try {
    await stale.goto(accounting);
    await expect(stale.getByRole("button", { name: "Hledat v aplikaci" })).toBeEnabled();
    await stale.getByLabel("Výchozí formát exportu").selectOption("csv");
    // WebKit marks the original tab hidden. A background tab should not refresh.
    await page.bringToFront();
    const method = page.getByLabel("Způsob evidence");
    await method.selectOption("flat-expenses");
    await expect(page.getByText(/U výdajového paušálu/)).toBeVisible();
    await method.selectOption("flat-tax");
    const band = page.getByLabel("Pásmo paušální daně");
    const info = page.getByRole("region", { name: /Měsíční záloha/ });
    await expect(info).toContainText("Vyberte své pásmo");
    await band.selectOption("1");
    const save = page.getByRole("button", { name: "Uložit změny" });
    await expect
      .poll(async () => {
        const heading = await info.getByRole("heading").boundingBox();
        const action = await save.boundingBox();
        return !!heading && !!action && heading.y > 0 && heading.y + heading.height < action.y;
      })
      .toBe(true);
    await expect(info.getByRole("link")).toHaveAttribute(
      "href",
      /^https:\/\/financnisprava\.gov\.cz\//
    );
    await expect(info.getByRole("link")).toHaveAttribute("rel", /noreferrer/);
    await expect(info).toHaveAccessibleName(/1\. pásmo/);
    // A failed refresh must not replace a dirty form with the route error page.
    const query = /\/remote\/[^/]+\/getAccountingSettings(\?|$)/;
    await page.route(query, (route) => route.abort());
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByText(/Aktuálnost nastavení se nepodařilo ověřit/)).toBeVisible();
    await expect(info).toHaveCount(0);
    await expect(band).toHaveValue("1");
    await page.unroute(query);
    await page.getByRole("button", { name: "Zkusit znovu" }).click();
    await expect(info).toHaveAccessibleName(/1\. pásmo/);
    await method.selectOption("records");
    await expect(info).toHaveCount(0);
    await method.selectOption("flat-tax");
    await expect(band).toHaveValue("1");
    await expect(page.getByRole("button", { name: "Uložit změny" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320
    );
    await page.getByRole("button", { name: "Uložit změny" }).click();
    await expect(page.getByRole("status")).toHaveText("Uloženo");
    await stale.bringToFront();
    await stale.getByRole("button", { name: "Uložit změny" }).click();
    await expect(stale.getByRole("alert")).toContainText("nejsou aktuální");
    await expect(stale.getByRole("alert")).toBeFocused();
    await expect(stale.getByLabel("Výchozí formát exportu")).toHaveValue("csv");
    await stale.getByRole("button", { name: /Zahodit změny a načíst/ }).click();
    const otherBand = stale.getByLabel("Pásmo paušální daně");
    await expect(otherBand).toHaveValue("1");
    await expect(stale.getByLabel("Výchozí formát exportu")).toHaveValue("bundle");
    // A clean form must show the saved band again when the user returns.
    await otherBand.selectOption("2");
    await stale.getByRole("button", { name: "Uložit změny" }).click();
    await expect(stale.getByRole("status")).toHaveText("Uloženo");
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(band).toHaveValue("2");
    // A VAT change affects the warning even while a band edit is still unsaved.
    await otherBand.selectOption("3");
    await page.getByRole("link", { name: "Upravit ve fakturačním profilu" }).click();
    await expect(page).toHaveURL(/#dph$/);
    await expect(page.getByRole("radio", { name: "Neplátce DPH", exact: true })).toBeInViewport();
    await page.getByRole("radio", { name: "Plátce DPH", exact: true }).click();
    await page.getByLabel("DIČ", { exact: true }).fill("CZ12345678");
    await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
    await expect(page.getByText("Nové faktury už používají", { exact: false })).toBeVisible();
    await stale.bringToFront();
    await stale.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(stale.getByRole("region", { name: /Měsíční záloha/ })).toContainText(
      "plátcovství DPH"
    );
    await expect(otherBand).toHaveValue("3");
  } finally {
    await stale.close();
  }
});
