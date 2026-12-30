import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.5.249" } });

test("the palette opens contextual actions and keeps navigation usable on a phone", async ({
  page,
}) => {
  const { path, customer } = await prepareInvoiceProfile(page);
  const search = page.getByRole("dialog", { name: "Hledat v aplikaci" });
  const input = search.getByRole("searchbox");
  const link = (name: string) => search.getByRole("link", { name });
  const trigger = page.getByRole("button", { name: "Hledat v aplikaci" });
  const listSearch = page.getByRole("searchbox", { name: "Hledat fakturu" });

  await listSearch.focus();
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  const field = search.locator('[data-slot="input-group"]');
  await expect(field).toBeVisible();
  const inset = await field.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const dialog = node.closest('[role="dialog"]')!.getBoundingClientRect();
    return Math.min(box.left - dialog.left, dialog.right - box.right);
  });
  expect(inset).toBeGreaterThan(0);
  await expect(link("Nová faktura")).toHaveAttribute("href", path + "/faktury/nova");
  await expect(link("Nová faktura")).toHaveAttribute("data-active", "");
  await page.emulateMedia({ forcedColors: "active" });
  if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
    await expect(link("Nová faktura")).toHaveCSS("outline-style", "solid");
  }
  await page.emulateMedia({ forcedColors: "none" });
  await input.press("ArrowDown");
  await expect(link("Nový kontakt")).toBeFocused();
  await expect(link("Nový kontakt")).toHaveAttribute("data-active", "");
  await expect(search.locator("a[data-active]")).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await expect(link("Nová faktura")).toBeFocused();
  await input.fill("koncept");
  await input.press("ArrowDown");
  await expect(link("Koncepty")).toBeFocused();
  await page.keyboard.press("y");
  await expect(input).toHaveValue("koncepty");
  await expect(link("Koncepty")).toHaveAttribute("href", path + "/faktury?status=draft");
  // Toggle before the close animation finishes. The previous query must be cleared.
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(listSearch).toBeFocused();

  await page.setViewportSize({ width: 320, height: 410 });
  await trigger.click();
  await expect(input).toHaveValue("");
  await expect(search).toBeInViewport({ ratio: 1 });
  await input.fill("aviza");
  await expect(link("Bankovní avíza")).toHaveAttribute("href", path + "/nastaveni/banka#aviza");
  await input.fill("sici dilna");
  await expect(link("Šicí dílna")).toBeVisible();
  await expect(search.getByRole("button", { name: "Zavřít" })).toBeInViewport({ ratio: 1 });
  expect(await search.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await link("Šicí dílna").click();
  await expect(page).toHaveURL(path + "/kontakty/" + customer.id);
  await trigger.click();
  await expect(link("Nová faktura")).toHaveAttribute(
    "href",
    path + "/faktury/nova?customer=" + customer.id
  );
  await input.fill("novy kontakt");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "Nový kontakt" })).toBeVisible();
  await expect(page).toHaveURL(path + "/kontakty");
  await page.keyboard.press("Control+k");
  await expect(search).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const filter = page.getByRole("searchbox", { name: "Hledat kontakt" });
  await filter.fill("sici");
  await expect(page).toHaveURL(path + "/kontakty?search=sici");
  for (let attempt = 0; attempt < 2; attempt++) {
    await trigger.click();
    await link("Nový kontakt").click();
    await expect(page.getByRole("dialog", { name: "Nový kontakt" })).toBeVisible();
    await expect(page).toHaveURL(path + "/kontakty?search=sici");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(filter).toHaveValue("sici");
  }

  await trigger.click();
  await input.fill("polozka");
  await search.getByRole("button", { name: "Vymazat hledání" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await link("Nová položka ceníku").click();
  await expect(page.getByRole("dialog", { name: "Přidat položku" })).toBeVisible();
  await expect(page).toHaveURL(path + "/cenik");
  await page.reload();
  await expect(page.getByRole("button", { name: "Přidat položku" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto(path + "/faktury/nova");
  await trigger.click();
  await expect(link("Nový kontakt")).toBeVisible();
  await expect(link("Nová faktura")).toHaveCount(0);
});

test("the help dialog and mobile navigation link to the public guides in a new tab", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.203" });
  await prepareInvoiceProfile(page);
  await page.getByRole("banner").getByRole("button", { name: "Nápověda" }).click();
  const help = page.getByRole("dialog", { name: "Nápověda" });
  const desktop = help.getByRole("link", { name: "Návody Cinkbotu" });
  await expect(desktop).toBeVisible();
  await expect(desktop).toHaveAttribute("href", "https://cinkbot.cz/docs");
  await expect(desktop).toHaveAttribute("target", "_blank");
  await expect(desktop).toHaveAttribute("rel", "noopener noreferrer");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole("button", { name: "Otevřít nabídku" }).click();
  const mobile = page
    .getByRole("dialog", { name: "Nabídka" })
    .getByRole("link", { name: "Nápověda" });
  await expect(mobile).toBeInViewport({ ratio: 1 });
  await expect(mobile).toHaveAttribute("href", "https://cinkbot.cz/docs");
  await expect(mobile).toHaveAttribute("target", "_blank");
  await expect(mobile).toHaveAttribute("rel", "noopener noreferrer");
});

test("back cancels a palette request before Enter can follow a late result", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.250" });
  const { path } = await prepareInvoiceProfile(page);
  const active = path + "/kontakty";
  await page.goto(active);
  await page.getByRole("tab", { name: /Archiv/ }).click();
  await expect(page).not.toHaveURL(active);
  const request = /\/remote\/[^/]+\/searchDirectory(\?|$)/;
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(request, async (route) => {
    pending.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Hledat v aplikaci" });
    const input = dialog.getByRole("searchbox");
    await input.fill("sici dilna");
    await input.press("Enter");
    await pending.promise;
    await page.goBack();
    await expect(page).toHaveURL(active);
    await expect(dialog).toHaveCount(0);
  } finally {
    release.resolve();
  }
  await page.unrouteAll({ behavior: "wait" });
  await expect(page).toHaveURL(active);
});
