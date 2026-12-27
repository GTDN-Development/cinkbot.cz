import { expect, it } from "vitest";
import { palette, paletteKeys, profileColors } from "@cinkbot/core/profile-colors";
import {
  appearanceColors,
  invoiceAccent,
  defaultAppearance,
  defaultSupplierSettings,
  formatInvoiceNumber,
  continueInvoiceSeries,
  formatVariableSymbol,
  missingSupplierFields,
  supplierSettings,
  tagColors,
} from "@cinkbot/core/supplier";

const initial = defaultSupplierSettings("supplier", "Supplier");

it("previews the original three-digit format for legacy clients", () => {
  const legacy = { numberFormat: "custom", numberPrefix: "FA-", nextNumber: 42 } as const;
  expect(formatInvoiceNumber(legacy, 2026)).toBe("FA-2026-042");
  expect(formatVariableSymbol(legacy, 2026)).toBe("2026042");
});

it.each([
  ["FB20260042", "FB20260043", "FB20270001", "20260043"],
  ["12026001", "12026002", "12027001", "2026002"],
  ["A/2026-009", "A/2026-010", "A/2027-001", "2026010"],
  ["2026/099", "2026/100", "2027/001", "2026100"],
  ["2026.99", "2026.100", "2027.01", "2026100"],
  ["2026000001", "2026000002", "2027000001", "2026000002"],
  ["2026-5", "2026-6", "2027-1", "20266"],
])("continues %s including the padding of the variable symbol", (last, next, reset, symbol) => {
  const proposal = continueInvoiceSeries(last, 2026);
  expect(proposal).not.toBeNull();
  const settings = supplierSettings.parse({ ...initial, ...proposal });
  expect(formatInvoiceNumber(settings, 2026)).toBe(next);
  expect(formatInvoiceNumber({ ...settings, nextNumber: 1 }, 2027)).toBe(reset);
  expect(formatVariableSymbol(settings, 2026)).toBe(symbol);
});

it.each(["", "42", "2026-0", "FA-2026-0000000", "FA-2026-999999", "FB20250042", "2026-008X"])(
  "does not infer a series from %s",
  (last) => {
    expect(continueInvoiceSeries(last, 2026)).toBeNull();
  }
);

it("accepts only known PDF templates, palette colors and a boolean QR setting", () => {
  const { appearance, ...legacy } = initial;
  expect(appearance).toEqual({ template: "classic-v3", color: "plum", qrPayment: true });
  expect(supplierSettings.parse(legacy).appearance).toEqual(defaultAppearance);
  for (const template of [
    "classic-v1",
    "classic-v2",
    "classic-v3",
    "bold-v1",
    "bold-v2",
    "compact-v1",
    "compact-v2",
  ]) {
    const saved = { ...initial, appearance: { ...appearance, template } };
    expect(supplierSettings.parse(saved)).toEqual(saved);
  }
  for (const invalid of [
    { template: "unknown" },
    { color: "#123456" },
    { qrPayment: "false" },
    { qrPayload: "custom" },
  ]) {
    const result = supplierSettings.safeParse({
      ...initial,
      appearance: { ...appearance, ...invalid },
    });
    expect(result.error?.issues[0]?.path[0]).toBe("appearance");
  }
});

it("darkens only new accents on older layouts with reversed text", () => {
  expect(invoiceAccent("bold-v1", "plum")).toBe(appearanceColors.plum);
  expect(invoiceAccent("compact-v1", "orange")).toContain("color-mix");
  expect(invoiceAccent("bold-v2", "orange")).toBe(tagColors.orange);
});

it("keeps the original and extended inks of issued invoices stable", () => {
  const original = {
    plum: "#2b1936",
    graphite: "#262629",
    navy: "#1e3a5f",
    forest: "#1e4d3b",
    rust: "#983712",
  };
  const extended = {
    blue: "#2563eb",
    violet: "#7c3aed",
    pink: "#db2777",
    red: "#dc2626",
    orange: "#ea580c",
    green: "#059669",
    slate: "#64748b",
  };
  expect(appearanceColors).toMatchObject({ ...original, ...extended });
  for (const template of ["classic-v1", "classic-v2", "compact-v1", "bold-v1"] as const) {
    for (const key of Object.keys(original) as (keyof typeof original)[]) {
      expect(invoiceAccent(template, key)).toBe(original[key]);
    }
    for (const key of Object.keys(extended) as (keyof typeof extended)[]) {
      expect(invoiceAccent(template, key)).toBe(
        "color-mix(in srgb, " + extended[key] + " 78%, black)"
      );
    }
  }
});

it("shares the base palette across profiles, tags and documents with independent IDs", () => {
  expect(profileColors).toEqual([
    "default",
    "blue",
    "teal",
    "green",
    "amber",
    "orange",
    "tomato",
    "raspberry",
    "rose",
    "violet",
    "indigo",
    "slate",
  ]);
  expect(new Set(Object.values(palette)).size).toBe(paletteKeys.length);
  expect(tagColors).toMatchObject(palette);
  expect(appearanceColors).toMatchObject(tagColors);
  expect(defaultAppearance.color).toBe("plum");
  expect(tagColors).toMatchObject({
    tomato: "#e54d2e",
    raspberry: "#bb1153",
  });
  for (const color of Object.keys(appearanceColors)) {
    const saved = { ...initial, appearance: { ...initial.appearance, color } };
    expect(supplierSettings.parse(saved).appearance.color).toBe(color);
  }
});

it("reports missing billing details in a stable order and treats whitespace as empty", () => {
  expect(missingSupplierFields({ ...initial, name: "  ", street: " ", city: "\t" })).toEqual([
    "ico",
    "street",
    "city",
    "postalCode",
    "name",
  ]);
  expect(missingSupplierFields({ ...initial, ico: "01234567", city: "Písek" })).toEqual([
    "street",
    "postalCode",
  ]);
});

it("requires a VAT ID only for VAT payers and identified persons", () => {
  const complete = {
    ...initial,
    ico: "01234567",
    street: "Polní 1",
    city: "Písek",
    postalCode: "397 01",
  };
  expect(missingSupplierFields(complete)).toEqual([]);
  for (const vatStatus of ["payer", "identified"] as const) {
    expect(missingSupplierFields({ ...complete, vatStatus, dic: "  " })).toEqual(["dic"]);
    expect(missingSupplierFields({ ...complete, vatStatus, dic: "CZ01234567" })).toEqual([]);
  }
});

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
  ["numberDigits", 0],
  ["numberDigits", 7],
  ["numberSeparator", "<"],
  ["emailSubject", "Faktura\r\nBcc: extra@example.test"],
  ["reminderSubject", "Upomínka\n"],
  ["defaultPaymentMethod", "bitcoin"],
  ["defaultUnit", "hod\nks"],
  ["defaultIntro", "i".repeat(1001)],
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

it("accepts older settings and requires distinct, nonempty domestic accounts", () => {
  const { additionalBankAccounts: _, ...legacy } = initial;
  expect(supplierSettings.parse(legacy).additionalBankAccounts).toEqual([]);
  const primary = { ...initial, bankAccount: "12345/0100" };
  const secondary = "12-34567/0300";
  expect(
    supplierSettings.parse({ ...primary, additionalBankAccounts: [" " + secondary] })
      .additionalBankAccounts
  ).toEqual([secondary]);
  for (const accounts of [
    [""],
    [" "],
    ["123/42"],
    ["1234567-12345/0100"],
    [primary.bankAccount],
    [secondary, secondary + " "],
  ]) {
    const result = supplierSettings.safeParse({ ...primary, additionalBankAccounts: accounts });
    expect(result.error?.issues[0]?.path[0]).toBe("additionalBankAccounts");
  }
});
