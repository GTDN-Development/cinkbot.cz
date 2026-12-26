import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { customerRecord } from "@cinkbot/core/directory";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.164" } });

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
  await expect(button("Opravit vybrané faktury (0)")).toBeDisabled();
  await dialog
    .getByRole("checkbox", { name: "Opravit fakturu " + first.number, exact: true })
    .check();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button("Opravit vybrané faktury (1)").click();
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
