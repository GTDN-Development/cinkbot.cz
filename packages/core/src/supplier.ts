import { z } from "zod";
import { czechIban } from "./payment-qr.ts";
import { accountKey } from "./bank-account.ts";
import { isXmlText } from "./invoice-text.ts";
import { fruitPalette, legacyPalette, paletteKeys, type PaletteKey } from "./profile-colors.ts";

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\r\n\0]*$/, "Use a single line.");

export { accountKey };

const bankAccount = line(22).regex(
  /^(?:(?:\d{1,6}-)?\d{2,10}\/\d{4})?$/,
  "Use a domestic account number and a four-digit bank code."
);

export const bankAccountLabels = z.record(
  bankAccount.min(1),
  line(40)
    .min(1)
    .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u)
);

export const logoMaxBytes = 2 * 1024 * 1024;
export const logoMaxPixels = 16_777_216;
export const logoChange = z
  .string()
  .min(1)
  .max(Math.ceil(logoMaxBytes / 3) * 4)
  .nullable()
  .optional();

export const invoiceImageChanges = { logoChange, stampChange: logoChange };
const imageId = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .nullable()
  .optional();

export const tagColors = {
  ...legacyPalette,
  red: "#dc2626",
} as const;

// Invoices store a color ID, not a rendered PDF. Keep the original IDs and their
// rendering rules intact, even when a current template is used to reprint one.
export type FruitInk = `fruit-${PaletteKey}`;
export function fruitInkFor(key: PaletteKey): FruitInk {
  return `fruit-${key}`;
}

export const appearanceColors = {
  ...tagColors,
  rust: "#983712",
  burgundy: "#74243e",
  forest: "#1e4d3b",
  navy: "#1e3a5f",
  graphite: "#262629",
  ...(Object.fromEntries(
    paletteKeys.map((key) => [fruitInkFor(key), fruitPalette[key].ink])
  ) as Record<FruitInk, string>),
} as const;

export const invoiceAppearance = z.strictObject({
  template: z
    .enum([
      "classic-v3",
      "compact-v2",
      "bold-v2",
      "classic-v2",
      "compact-v1",
      "bold-v1",
      "classic-v1",
    ])
    .describe(
      "Keep the saved template on edits unless the user asks for a new layout. New invoices use the profile preference from prepare_invoice."
    ),
  color: z
    .enum(Object.keys(appearanceColors) as (keyof typeof appearanceColors)[])
    .describe(
      "Keep the saved ink on edits. For new selections use a fruit- ID, or omit appearance to use the profile preference."
    ),
  logoId: imageId.describe(
    "Use the profile logo from prepare_invoice or keep the saved reference. Null hides the logo on this invoice."
  ),
  stampId: imageId.describe(
    "Use the profile stamp and signature from prepare_invoice or keep the saved reference. Null hides the image on this invoice."
  ),
  qrPayment: z.boolean().describe("Enable QR payment on eligible issued bank-transfer invoices."),
});
export type InvoiceAppearance = z.infer<typeof invoiceAppearance>;

// The original five inks were printed verbatim. Freeze this exception independently
// of the tag picker so reprinting an old document never changes its colors.
const originalInks = new Set(["plum", "graphite", "navy", "forest", "rust"]);

export function isFruitInk(color: InvoiceAppearance["color"]): color is FruitInk {
  return color.startsWith("fruit-");
}

export function invoicePrintColors(
  template: InvoiceAppearance["template"],
  color: InvoiceAppearance["color"]
) {
  if (isFruitInk(color)) {
    const { ink, rule } = fruitPalette[color.slice("fruit-".length) as PaletteKey];
    return { ink, rule, legacy: false };
  }
  const accent = appearanceColors[color];
  const darker = "color-mix(in srgb, " + accent + " 78%, black)";
  if (["classic-v1", "classic-v2", "compact-v1", "bold-v1"].includes(template)) {
    const ink = originalInks.has(color) ? accent : darker;
    return { ink, rule: ink, legacy: true };
  }
  // v2/light.css applies this same mix to type, keeping the rule at full strength.
  return { ink: darker, rule: accent, legacy: true };
}

export const defaultAppearance: InvoiceAppearance = {
  template: "classic-v3",
  color: "fruit-plum",
  qrPayment: true,
};

const numberDigits = z.int().min(1).max(6);
const numberSeparator = z.enum(["-", "", "/", "."]);
const paymentMethod = z.enum(["bank", "cash"]);
const unit = line(40);
const intro = z
  .string()
  .trim()
  .max(1000)
  .regex(/^[^\0]*$/);
const subject = z
  .string()
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]*$/)
  .trim()
  .max(200);
const message = z
  .string()
  .max(5000)
  .regex(/^[^\0]*$/);

// Only these identity and contact fields may be copied to historical invoices.
// Keep banking, numbering, appearance and message templates outside this allowlist.
export const supplierBilling = z.strictObject({
  name: line(100).min(1),
  ico: line(8).regex(/^(?:\d{8})?$/, "Use an eight-digit company ID."),
  dic: line(12)
    .toUpperCase()
    .regex(/^(?:CZ\d{8,10})?$/, "Use CZ followed by 8 to 10 digits."),
  subtitle: line(200),
  street: line(200),
  postalCode: line(6).regex(/^(?:\d{3} ?\d{2})?$/, "Use a five-digit postal code."),
  city: line(100),
  registry: z
    .string()
    .trim()
    .max(500)
    .regex(/^[^\0]*$/),
  email: line(254).pipe(z.union([z.literal(""), z.email()])),
  phone: line(30).regex(/^(?:\+?[\d(][\d ().-]*\d)?$/, "Use a phone number."),
});

// An empty string explicitly clears an optional field. Omit new settings in
// legacy writes so an older client cannot reset saved preferences.
export const supplierWrite = z
  .strictObject({
    organizationId: z.string().min(1).max(128),
    version: z.int().nonnegative().max(2147483647),
    ...supplierBilling.shape,
    vatStatus: z.enum(["nonpayer", "payer", "identified"]),
    numberFormat: z.enum(["year-dash", "year", "custom"]),
    numberPrefix: line(20),
    numberDigits: numberDigits.optional(),
    numberSeparator: numberSeparator.optional(),
    // Let a form opened before the upgrade receive a conflict and refresh.
    // Saving still requires an explicit current year.
    seriesYear: z.int().min(1000).max(9999).optional(),
    nextNumber: z.int().min(1).max(999999),
    variableSymbol: z.boolean(),
    dueDays: z.int().min(0).max(365),
    defaultPaymentMethod: paymentMethod.optional(),
    defaultUnit: unit.optional(),
    defaultIntro: intro.optional(),
    emailSubject: subject.optional(),
    emailTemplate: message,
    reminderSubject: subject.optional(),
    reminderTemplate: message.optional(),
    bankAccount,
    additionalBankAccounts: z.array(bankAccount.min(1)).optional(),
    bankAccountLabels: bankAccountLabels.optional(),
    appearance: invoiceAppearance.optional(),
  })
  .refine(
    ({ bankAccount, additionalBankAccounts }) => {
      const accounts = [bankAccount, ...(additionalBankAccounts ?? [])];
      return new Set(accounts).size === accounts.length;
    },
    {
      path: ["additionalBankAccounts"],
      message: "Each bank account must be unique.",
    }
  )
  .refine((value) => value.vatStatus === "nonpayer" || value.dic !== "", {
    path: ["dic"],
    message: "A VAT ID is required for the selected VAT status.",
  })
  .refine(
    (value) =>
      value.numberFormat !== "custom" ||
      value.numberPrefix !== "" ||
      value.numberSeparator === "/" ||
      value.numberSeparator === ".",
    {
      path: ["numberPrefix"],
      message: "Enter a custom invoice prefix.",
    }
  );

export const supplierSettings = supplierWrite.safeExtend({
  seriesYear: supplierWrite.shape.seriesYear.unwrap(),
  additionalBankAccounts: supplierWrite.shape.additionalBankAccounts.unwrap().default([]),
  appearance: invoiceAppearance.default(defaultAppearance),
  numberDigits: numberDigits.default(3),
  numberSeparator: numberSeparator.default("-"),
  defaultPaymentMethod: paymentMethod.default("bank"),
  defaultUnit: unit.default("ks"),
  defaultIntro: intro.default(""),
  emailSubject: subject.default(""),
  reminderSubject: subject.default(""),
  reminderTemplate: message.default(""),
});
export type SupplierSettings = z.infer<typeof supplierSettings>;

// Keep the stored spelling for references in recurring invoices and bank
// connections. Never silently merge two aliases from a legacy profile.
export function accountsByKey(accounts: readonly string[]) {
  const byKey = new Map<string, string | null>();
  for (const account of accounts) {
    const key = accountKey(account);
    byKey.set(key, byKey.has(key) ? null : account);
  }
  return byKey;
}

// Reads must accept legacy settings. An unrelated change must not force a
// supplier to rewrite old accounts or lose their associated bank connections.
export function checkSupplierWrite(
  input: Pick<
    z.output<typeof supplierWrite>,
    "bankAccount" | "additionalBankAccounts" | "bankAccountLabels" | "numberPrefix"
  >,
  saved: SupplierSettings
) {
  const issues: { field: string; code: string }[] = [];
  if (input.bankAccount && input.bankAccount !== saved.bankAccount && !czechIban(input.bankAccount))
    issues.push({ field: "bankAccount", code: "invalid_bank_account" });
  const previous = [saved.bankAccount, ...saved.additionalBankAccounts];
  const existing = new Set(previous);
  const byKey = accountsByKey(previous);
  const additional = input.additionalBankAccounts ?? saved.additionalBankAccounts;
  const labels = input.bankAccountLabels ?? saved.bankAccountLabels;
  const registeredLabels: Record<string, string> = {};
  const seen = new Set<string>();
  const [bankAccount, ...additionalBankAccounts] = [input.bankAccount, ...additional].map(
    (value, index) => {
      const field = index ? "additionalBankAccounts." + (index - 1) : "bankAccount";
      const key = accountKey(value);
      const original = byKey.get(key);
      const identity = original === null ? value : key;
      if (seen.has(identity) || (original === null && !existing.has(value)))
        issues.push({ field, code: "duplicate_bank_account" });
      else if (index && !existing.has(value) && !czechIban(value))
        issues.push({ field, code: "invalid_bank_account" });
      seen.add(identity);
      // Keep labels with the account, even when changing the default or its
      // zero padding. Dropping an account also drops its private label.
      const label = labels?.[value] ?? labels?.[original ?? value];
      if (value && label) registeredLabels[original ?? value] = label;
      return original ?? value;
    }
  );
  if (input.numberPrefix !== saved.numberPrefix && !isXmlText(input.numberPrefix))
    issues.push({ field: "numberPrefix", code: "invalid_xml_character" });
  return {
    issues,
    accounts: { bankAccount, additionalBankAccounts, bankAccountLabels: registeredLabels },
  };
}

// The web settings form also owns the URL, avatar, images, bank accounts and defaults.
// Agents get an explicit field projection even for profiles still in onboarding.
export const billingProfileFields = supplierBilling.extend({
  vatStatus: supplierSettings.shape.vatStatus,
});
export const billingProfile = z.object({
  organizationId: supplierSettings.shape.organizationId,
  version: supplierSettings.shape.version,
  ...billingProfileFields.shape,
});

const billingFields = ["ico", "street", "city", "postalCode", "name", "dic"] as const;

export function missingSupplierFields(
  supplier: Pick<SupplierSettings, (typeof billingFields)[number] | "vatStatus">
) {
  return billingFields.filter(
    (field) => (field !== "dic" || supplier.vatStatus !== "nonpayer") && !supplier[field].trim()
  );
}

const pragueDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Prague",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function pragueToday(now = new Date()) {
  return pragueDate.format(now);
}

export function currentYear() {
  return Number(pragueToday().slice(0, 4));
}

export function defaultSupplierSettings(organizationId: string, name: string): SupplierSettings {
  return {
    organizationId,
    version: 0,
    name,
    ico: "",
    dic: "",
    subtitle: "",
    street: "",
    postalCode: "",
    city: "",
    registry: "",
    email: "",
    phone: "",
    vatStatus: "nonpayer",
    numberFormat: "year-dash",
    numberPrefix: "",
    numberDigits: 3,
    numberSeparator: "-",
    seriesYear: currentYear(),
    nextNumber: 1,
    variableSymbol: true,
    dueDays: 14,
    defaultPaymentMethod: "bank",
    defaultUnit: "ks",
    defaultIntro: "",
    emailSubject: "",
    emailTemplate: "",
    reminderSubject: "",
    reminderTemplate: "",
    bankAccount: "",
    additionalBankAccounts: [],
    bankAccountLabels: {},
    appearance: { ...defaultAppearance },
  };
}

type NumberSeries = Pick<
  SupplierSettings,
  "numberFormat" | "numberPrefix" | "numberSeparator" | "numberDigits" | "nextNumber"
>;

// A caller can still preview older three-field numbering settings.
type PreviewSeries = Pick<NumberSeries, "numberFormat" | "numberPrefix" | "nextNumber"> &
  Partial<Pick<NumberSeries, "numberSeparator" | "numberDigits">>;

function sequence(settings: Pick<PreviewSeries, "numberDigits" | "nextNumber">) {
  // Settings previews may contain invalid values from a form submission.
  return String(settings.nextNumber).padStart(Math.min(6, settings.numberDigits ?? 3), "0");
}

export function formatVariableSymbol(
  settings: Pick<PreviewSeries, "numberDigits" | "nextNumber">,
  year: number
) {
  return String(year) + sequence(settings);
}

export function formatInvoiceNumber(settings: PreviewSeries, year: number) {
  const prefix = settings.numberFormat === "custom" ? settings.numberPrefix : "";
  const separator =
    settings.numberFormat === "custom"
      ? (settings.numberSeparator ?? "-")
      : settings.numberFormat === "year"
        ? ""
        : "-";
  return prefix + year + separator + sequence(settings);
}

// Require the year in the pasted value. A short sequence alone is ambiguous
// and can still be entered via the manual counter field.
export function continueInvoiceSeries(last: string, year: number): NumberSeries | null {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null;
  const match = new RegExp("^(.{0,20}?)" + year + "([-./]?)([0-9]{1,6})$").exec(last.trim());
  if (!match || match[1] !== match[1].trim()) return null;
  const numberPrefix = match[1];
  const separator = numberSeparator.parse(match[2]);
  const nextNumber = Number(match[3]) + 1;
  if (nextNumber <= 1 || nextNumber > 999999) return null;
  const numberFormat =
    numberPrefix || separator === "/" || separator === "."
      ? "custom"
      : separator === "-"
        ? "year-dash"
        : "year";
  return {
    numberPrefix,
    numberFormat,
    numberSeparator: separator,
    numberDigits: match[3].length,
    nextNumber,
  };
}
