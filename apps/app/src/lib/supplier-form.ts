import { supplierSettings, type SupplierSettings } from "@cinkbot/core/supplier";

const messages: Partial<Record<keyof SupplierSettings, string>> = {
  name: "Zadejte jméno nebo název do 100 znaků.",
  ico: "IČO musí mít 8 číslic.",
  dic: "Zadejte DIČ ve tvaru CZ a 8 až 10 číslic.",
  postalCode: "Zadejte pětimístné PSČ.",
  email: "Zadejte platnou e-mailovou adresu.",
  phone: "Zkontrolujte formát telefonu.",
  numberPrefix: "Zadejte předponu do 20 znaků.",
  nextNumber: "Zadejte celé číslo od 1 do 999 999.",
  dueDays: "Zadejte počet dní od 0 do 365.",
  bankAccount: "Zadejte číslo účtu včetně kódu banky, například 123456789/0100.",
};

export function validateSupplier(input: SupplierSettings) {
  const parsed = supplierSettings.safeParse(input);
  const errors: Partial<Record<keyof SupplierSettings, string>> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof SupplierSettings;
      errors[field] = messages[field] ?? "Zkontrolujte zadanou hodnotu.";
    }
  }
  return { errors, value: parsed.data };
}

export const saveErrors = {
  duplicate: "Tento záznam už existuje.",
  not_found: "Záznam už není dostupný.",
  conflict: "Údaje mezitím někdo změnil. Před další úpravou načtěte aktuální verzi.",
  access_denied: "Nemáte oprávnění k úpravě tohoto profilu.",
  invalid_input: "Zkontrolujte zadané údaje.",
  network: "Uložení se nezdařilo. Zkontrolujte připojení a zkuste to znovu.",
};
