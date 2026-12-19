import { expect, it } from "vitest";
import {
  defaultSupplierSettings,
  formatInvoiceNumber,
  supplierSettings,
} from "@cinkbot/core/supplier";

const initial = defaultSupplierSettings("supplier", "Supplier");

it("allows gradual entry, keeps leading zeroes and previews numbers without reserving them", () => {
  expect(supplierSettings.parse(initial)).toEqual(initial);
  const settings = supplierSettings.parse({
    ...initial,
    ico: "01234567",
    dic: "cz01234567",
    vatStatus: "identified",
    postalCode: "123 45",
    bankAccount: "123456789/0100",
    phone: "+420 123 456 789",
    email: "billing@example.test",
    dueDays: 365,
    numberPrefix: "FA-",
  });
  expect(settings.ico).toBe("01234567");
  expect(settings.dic).toBe("CZ01234567");
  expect(formatInvoiceNumber(settings, 2026)).toBe("2026-001");
  expect(formatInvoiceNumber({ ...settings, numberFormat: "year" }, 2026)).toBe("2026001");
  expect(formatInvoiceNumber({ ...settings, numberFormat: "custom" }, 2026)).toBe("FA-2026-001");
  expect(formatInvoiceNumber({ ...settings, nextNumber: 999999 }, 2027)).toBe("2027-999999");
  expect(settings.nextNumber).toBe(1);
});

it.each([
  ["name", "  "],
  ["ico", "1234567"],
  ["dic", "12345678"],
  ["postalCode", "1234"],
  ["bankAccount", "1234567-12345/0100"],
  ["bankAccount", "12345/100"],
  ["email", "missing-domain"],
  ["nextNumber", 0],
  ["nextNumber", 1000000],
  ["nextNumber", 2.5],
  ["dueDays", -1],
  ["dueDays", 366],
  ["version", -1],
  ["variableSymbol", "false"],
] as const)("validates %s (%s)", (key, value) => {
  const result = supplierSettings.safeParse({ ...initial, [key]: value });
  expect(result.error?.issues[0]?.path).toEqual([key]);
});

it("attaches conditional errors to the field the owner needs to fill in", () => {
  const result = supplierSettings.safeParse({
    ...initial,
    vatStatus: "identified",
    numberFormat: "custom",
  });
  expect(result.error?.issues.map((issue) => issue.path)).toEqual([["dic"], ["numberPrefix"]]);
});
