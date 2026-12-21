import { z } from "zod";

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\r\n\0]*$/, "Use a single line.");

const bankAccount = line(22).regex(
  /^(?:(?:\d{1,6}-)?\d{2,10}\/\d{4})?$/,
  "Use a domestic account number and a four-digit bank code."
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

// Existing template IDs and color values are part of issued documents.
export const appearanceColors = {
  plum: "#2b1936",
  graphite: "#262629",
  navy: "#1e3a5f",
  forest: "#1e4d3b",
  rust: "#983712",
} as const;

export const invoiceAppearance = z.strictObject({
  template: z.enum(["classic-v1", "bold-v1"]),
  color: z.enum(["plum", "graphite", "navy", "forest", "rust"]),
  logoId: imageId.describe(
    "Use the profile logo from prepare_invoice or keep the saved reference. Null hides the logo on this invoice."
  ),
  stampId: imageId.describe(
    "Use the profile stamp and signature from prepare_invoice or keep the saved reference. Null hides the image on this invoice."
  ),
  qrPayment: z.boolean().describe("Enable QR payment on eligible issued bank-transfer invoices."),
});
export type InvoiceAppearance = z.infer<typeof invoiceAppearance>;
export const defaultAppearance: InvoiceAppearance = {
  template: "classic-v1",
  color: "plum",
  qrPayment: true,
};

// An empty string explicitly clears an optional field. Older clients omit appearance,
// so leave it out of the database update instead of resetting a saved preference.
export const supplierWrite = z
  .strictObject({
    organizationId: z.string().min(1).max(128),
    version: z.int().nonnegative().max(2147483647),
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
    vatStatus: z.enum(["nonpayer", "payer", "identified"]),
    numberFormat: z.enum(["year-dash", "year", "custom"]),
    numberPrefix: line(20),
    nextNumber: z.int().min(1).max(999999),
    variableSymbol: z.boolean(),
    dueDays: z.int().min(0).max(365),
    emailTemplate: z
      .string()
      .max(5000)
      .regex(/^[^\0]*$/),
    bankAccount,
    additionalBankAccounts: z.array(bankAccount.min(1)).default([]),
    appearance: invoiceAppearance.optional(),
  })
  .refine(
    ({ bankAccount, additionalBankAccounts }) => {
      const accounts = [bankAccount, ...additionalBankAccounts];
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
  .refine((value) => value.numberFormat !== "custom" || value.numberPrefix !== "", {
    path: ["numberPrefix"],
    message: "Enter a custom invoice prefix.",
  });

export const supplierSettings = supplierWrite.safeExtend({
  appearance: invoiceAppearance.default(defaultAppearance),
});
export type SupplierSettings = z.infer<typeof supplierSettings>;

const billingFields = ["ico", "street", "city", "postalCode", "name", "dic"] as const;

export function missingSupplierFields(
  supplier: Pick<SupplierSettings, (typeof billingFields)[number] | "vatStatus">
) {
  return billingFields.filter(
    (field) => (field !== "dic" || supplier.vatStatus !== "nonpayer") && !supplier[field].trim()
  );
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
    nextNumber: 1,
    variableSymbol: true,
    dueDays: 14,
    emailTemplate: "",
    bankAccount: "",
    additionalBankAccounts: [],
    appearance: { ...defaultAppearance },
  };
}

export function formatInvoiceNumber(
  settings: Pick<SupplierSettings, "numberFormat" | "numberPrefix" | "nextNumber">,
  year: number
) {
  const prefix = settings.numberFormat === "custom" ? settings.numberPrefix : "";
  const separator = settings.numberFormat === "year" ? "" : "-";
  return prefix + year + separator + String(settings.nextNumber).padStart(3, "0");
}
