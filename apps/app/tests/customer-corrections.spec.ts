import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { customerRecord } from "@cinkbot/core/directory";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

// Intercept the interrupted save in the page, before a service worker can forward it.
test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.164" } });

test("review selected contact fields from an inclusive date and update only approved invoices on a phone", async ({
  page,
}) => {
  const { path, customer, invoice } = await prepareInvoiceProfile(page);
  const issue = async (issueDate: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: { ...invoice, issueDate, dueDate: "2025-03-31" },
      })
    );
  const earlier = await issue("2025-02-28");
  const first = await issue("2025-03-01");
  const second = await issue("2025-03-02");
  const { archived: _, ...record } = customer;
  const updated = customerRecord.parse(
    await invoke(page, "update_customer", {
      ...record,
      name: "Nová dílna",
      email: "new@example.test",
    })
  );
  await page.goto(path + "/kontakty/" + customer.id);
  await expectTools(page, true);
  await page.setViewportSize({ width: 360, height: 740 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Aktualizovat faktury").click();
  const dialog = page.getByRole("dialog");
  await button("Další možnosti").click();
  await expect(
    dialog.getByRole("checkbox", { name: "Název", exact: true })
  ).toHaveAccessibleDescription("Nová dílna");
  await expect(
    dialog.getByRole("checkbox", { name: "Obec", exact: true })
  ).toHaveAccessibleDescription("Vymazat údaj");
  await dialog.getByRole("textbox", { name: "Vystaveno od (včetně)" }).fill("1. 3. 2025");
  await dialog.getByRole("checkbox", { name: "Název", exact: true }).check();
  await dialog.getByRole("textbox", { name: "Vystaveno do (včetně)" }).fill("28. 2. 2025");
  await expect(button("Náhled změn")).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Vystaveno do (včetně)" }).fill("");
  await button("Náhled změn").click();
  await expect(dialog.getByRole("checkbox", { name: /Opravit fakturu/ })).toHaveCount(2);
  await expect(dialog).toContainText("Šicí dílna");
  await expect(dialog).toContainText("Nová dílna");
  await expect(dialog).not.toContainText("new@example.test");
  await expect(button("Potvrdit opravy (0)")).toBeDisabled();
  await dialog
    .getByRole("checkbox", { name: "Opravit fakturu " + first.number, exact: true })
    .check();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button("Potvrdit opravy (1)").click();
  await expect(dialog).toContainText("Opravené faktury (1)");
  await button("Hotovo").click();
  await expect(dialog).not.toBeVisible();
  expect(await invoke(page, "read_invoice", { id: first.id })).toMatchObject({
    invoice: {
      version: 2,
      number: first.number,
      variableSymbol: first.variableSymbol,
      customer: {
        sourceVersion: updated.version,
        fields: { name: "Nová dílna", email: customer.email },
      },
    },
  });
  for (const original of [earlier, second]) {
    expect(await invoke(page, "read_invoice", { id: original.id })).toMatchObject({
      invoice: original,
    });
  }
  const selection = { customerId: customer.id, from: "2025-03-02", fields: ["name"] };
  const selected = [{ id: second.id, version: second.version, lockVersion: 0 }];
  expect(await invoke(page, "preview_customer_corrections", selection)).toMatchObject({
    customerVersion: updated.version,
    total: 1,
    items: selected,
  });
  expect(
    await invoke(page, "apply_customer_corrections", {
      ...selection,
      customerVersion: updated.version,
      selected,
    })
  ).toEqual({ updated: 1 });
});

test("the contact shortcut previews only changed invoices, preserves missing fields and rechecks locks", async ({
  page,
}) => {
  const { path, customer, invoice } = await prepareInvoiceProfile(page);
  const issue = async (issueDate: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: { ...invoice, issueDate, dueDate: "2025-03-31" },
      })
    );
  const earlier = await issue("2025-02-28");
  const first = await issue("2025-03-01");
  const second = await issue("2025-03-02");
  const skipped = await issue("2025-03-03");
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(path + "/kontakty/" + customer.id);
  await expectTools(page, true);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Upravit").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Jméno nebo název firmy").fill("Studio Lípa");
  await dialog.getByLabel("Kontaktní e-mail").fill("");
  await button("Uložit změny").click();
  await expect(page.getByText("Údaje kontaktu jsou uložené.")).toBeVisible();
  await button("Aktualizovat faktury").click();
  await expect(dialog.getByRole("textbox")).toHaveCount(1);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog).not.toContainText(customer.note);
  const from = dialog.getByRole("textbox");
  await from.fill("30. 2. 2025");
  await expect(button("Náhled změn")).toBeDisabled();
  await from.fill("1. 3. 2025");
  await expect(dialog.getByRole("status")).toContainText("3 faktury");
  await button("Náhled změn").click();
  await expect(dialog.getByRole("checkbox", { name: /Opravit fakturu/ })).toHaveCount(3);
  const excluded = dialog.getByRole("checkbox", { name: "Opravit fakturu " + skipped.number });
  await excluded.uncheck();
  await expect(dialog).not.toContainText(earlier.number!);
  await expect(dialog).not.toContainText(customer.email);
  await expect(dialog.getByText("Název", { exact: true })).toHaveCount(1);
  await expect(button("Potvrdit opravy (2)")).toBeEnabled();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const other = await page.context().newPage();
  await installToolManager(other);
  await other.goto(path + "/faktury");
  await expectTools(other, true);
  expect(
    await invoke(other, "set_invoice_lock", {
      requestId: randomUUID(),
      id: second.id,
      version: second.version,
      lockVersion: 0,
      locked: true,
    })
  ).toMatchObject({ lockVersion: 1 });
  await other.close();
  await button("Potvrdit opravy (2)").click();
  await expect(dialog.getByRole("alert")).toContainText("Žádné opravy se neuložily");
  expect(await invoke(page, "read_invoice", { id: first.id })).toMatchObject({ invoice: first });
  await button("Nový náhled").click();
  await expect(dialog).toContainText("Doklad je zamčený");
  await expect(excluded).not.toBeChecked();
  // The contact itself can also change while the review is open.
  const { archived: _, ...record } = customer;
  await invoke(page, "update_customer", {
    ...record,
    version: customer.version + 1,
    name: "Ateliér Lípa",
    email: "",
  });
  await button("Potvrdit opravy (1)").click();
  await expect(page.locator("main h1")).toHaveText("Ateliér Lípa");
  await expect(dialog.getByRole("alert")).toContainText("Žádné opravy se neuložily");
  await button("Nový náhled").click();
  await expect(dialog).toContainText("Ateliér Lípa");
  await expect(excluded).not.toBeChecked();
  const interrupted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    /\/remote\/[^/]+\/applyCustomerChanges(\?|$)/,
    async (route) => {
      interrupted.resolve();
      await release.promise;
      await route.abort("failed");
    },
    { times: 1 }
  );
  await button("Potvrdit opravy (1)").click();
  await interrupted.promise;
  try {
    await page.keyboard.press("Escape");
    await expect(button("Potvrdit opravy (1)")).toBeDisabled();
  } finally {
    release.resolve();
  }
  await expect(dialog.getByRole("alert")).toContainText("Uložení se nepodařilo ověřit");
  await button("Nový náhled").click();
  await expect(excluded).not.toBeChecked();
  await button("Potvrdit opravy (1)").click();
  await expect(dialog).toContainText("Opravené faktury (1)");
  await button("Hotovo").click();
  expect(await invoke(page, "read_invoice", { id: first.id })).toMatchObject({
    invoice: { version: 2, customer: { fields: { name: "Ateliér Lípa", email: customer.email } } },
  });
  for (const original of [earlier, second, skipped]) {
    expect(await invoke(page, "read_invoice", { id: original.id })).toMatchObject({
      invoice: original,
    });
  }
});

test("editing a contact from the directory offers invoice updates only for billing changes", async ({
  page,
}) => {
  const { path, customer, invoice, id } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice });
  await page.goto(path + "/kontakty");
  await expectTools(page, true);
  const edit = async () => {
    await page.getByRole("button", { name: "Akce pro " + customer.name }).click();
    await page.getByRole("menuitem", { name: "Upravit" }).click();
  };
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Uložit změny" });
  const link = page.getByRole("link", { name: "Aktualizovat faktury" });
  await edit();
  await dialog.getByLabel("Poznámka").fill("Aktualizace poznámky");
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Aktualizace poznámky").first()).toBeVisible();
  await expect(link).toHaveCount(0);
  await edit();
  await dialog.getByLabel("Jméno nebo název firmy").fill("Dílna Větev");
  await save.click();
  await link.click();
  await expect(dialog).toContainText("Dílna Větev");
  await expect(dialog.getByRole("status")).toContainText("1 faktura");
  await expect(page).toHaveURL(path + "/kontakty/" + customer.id);
  await page.keyboard.press("Escape");
  await page.reload();
  await expectTools(page, true);
  await expect(dialog).toBeHidden();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({ invoice: { version: 1 } });
});
