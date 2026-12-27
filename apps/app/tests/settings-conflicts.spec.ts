import { randomUUID } from "node:crypto";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { defaultSupplierSettings } from "@cinkbot/core/supplier";
import { expect, test } from "@playwright/test";
import { z } from "zod";
import { compareSupplier } from "../src/lib/settings/compare-supplier.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.165" } });

test("reviewing a stale December form keeps independent edits and January's counter", () => {
  const saved = {
    ...defaultSupplierSettings(randomUUID(), "Dílna"),
    seriesYear: 2030,
    nextNumber: 54,
  };
  const local = { ...saved, city: "Brno", nextNumber: 60 };
  const latest = { ...saved, seriesYear: 2031, nextNumber: 2 };
  let merged;
  const review = compareSupplier(saved, local, latest, (result) => (merged = result));
  expect(review.differences).toMatchObject([
    { label: "Další pořadové číslo", latest: "2031 · 2", conflict: false },
  ]);
  review.apply({});
  expect(merged).toEqual({ ...latest, city: "Brno" });
});

test("a tool can refresh a clean profile but cannot replace edits in a mobile form", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  const city = page.getByLabel("Obec", { exact: true });
  const street = page.getByLabel("Ulice a číslo");
  const phone = page.getByLabel("Telefon na faktuře");
  const save = page.getByRole("button", { name: "Uložit fakturační profil" });
  const compare = page.getByRole("button", { name: "Porovnat změny" });
  const dialog = page.getByRole("dialog", { name: "Porovnat změny" });
  const apply = dialog.getByRole("button", { name: "Použít ve formuláři" });
  const read = () => invoke(page, "read_billing_profile");

  // Issuing a document can advance the counter without changing the saved profile version.
  await city.fill("Brno");
  invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
  );
  await save.click();
  await compare.click();
  await expect(dialog).toContainText("Další pořadové číslo");
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(city).toHaveValue("Brno");
  expect(await read()).toMatchObject({ city: "Plzeň" });
  await save.click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");

  const { version } = z
    .object({ version: z.number(), city: z.literal("Brno") })
    .parse(await read());
  const changes = { city: "Praha", name: "Nová dílna" };
  expect(await invoke(page, "update_billing_profile", { version, changes })).toMatchObject({
    ...changes,
    version: version + 1,
  });
  await expect(city).toHaveValue(changes.city);
  await expect(page.getByLabel("Jméno a příjmení nebo název firmy")).toHaveValue(changes.name);
  await expect(page).toHaveTitle(/Nová dílna/);

  await city.fill("Ostrava");
  await phone.fill("123 456 789");
  const remote = { city: "Zlín", street: "Nová 9" };
  expect(
    await invoke(page, "update_billing_profile", { version: version + 1, changes: remote })
  ).toMatchObject(remote);
  await expect(city).toHaveValue("Ostrava");
  await save.click();
  await compare.click();
  await expect(apply).toBeDisabled();
  await expect(dialog).toContainText("Nová 9");
  await expect(dialog).toContainText("Zlín");
  await expect(dialog).toContainText("Ostrava");
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)
  ).toBeLessThanOrEqual(1);
  await dialog.getByRole("radio", { name: /Moje úprava/ }).click();
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(city).toHaveValue("Ostrava");
  await expect(street).toHaveValue("Nová 9");
  await expect(phone).toHaveValue("123 456 789");
  expect(await read()).toMatchObject(remote);
  await save.click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  expect(await read()).toMatchObject({ city: "Ostrava", street: "Nová 9", phone: "123 456 789" });

  // Discarding a local draft reveals the latest saved profile, not a stale local copy.
  await city.fill("Neuložená obec");
  const saved = z.object({ version: z.number() }).parse(await read());
  expect(
    await invoke(page, "update_billing_profile", {
      version: saved.version,
      changes: { city: "Olomouc" },
    })
  ).toMatchObject({ city: "Olomouc" });
  await expect(city).toHaveValue("Neuložená obec");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await expect(city).toHaveValue("Olomouc");
});
