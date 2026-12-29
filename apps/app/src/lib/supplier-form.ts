import {
  accountKey,
  accountsByKey,
  supplierSettings,
  checkSupplierWrite,
  type SupplierSettings,
} from "@cinkbot/core/supplier";

const bankAccountError = "Zadejte číslo účtu včetně kódu banky, například 123456796/0100.";
const messages: Partial<Record<keyof SupplierSettings, string>> = {
  name: "Zadejte jméno nebo název do 100 znaků.",
  ico: "IČO musí mít 8 číslic.",
  dic: "Zadejte DIČ ve tvaru CZ a 8 až 10 číslic.",
  postalCode: "Zadejte pětimístné PSČ.",
  email: "Zadejte platnou e-mailovou adresu.",
  phone: "Zkontrolujte formát telefonu.",
  numberPrefix: "Zadejte předponu do 20 znaků.",
  numberDigits: "Vyberte počet číslic od 1 do 6.",
  numberSeparator: "Vyberte oddělovač roku a pořadí.",
  emailSubject: "Zadejte předmět na jeden řádek do 200 znaků.",
  reminderSubject: "Zadejte předmět na jeden řádek do 200 znaků.",
  nextNumber: "Zadejte celé číslo od 1 do 999 999.",
  dueDays: "Zadejte počet dní od 0 do 365.",
  bankAccount: bankAccountError,
  additionalBankAccounts: "Zkontrolujte čísla účtů a kódy bank.",
  bankAccountLabels: "Zadejte název na jeden řádek do 40 znaků bez řídicích znaků.",
};

// Look up a name by number, never by row. Extra leading zeros still identify
// the saved account unless two historical spellings coexist in this profile.
export function labelAccounts(draft: SupplierSettings, saved: SupplierSettings) {
  const byKey = accountsByKey([saved.bankAccount, ...saved.additionalBankAccounts]);
  return [draft.bankAccount, ...draft.additionalBankAccounts].map((value) => {
    const account = supplierSettings.shape.bankAccount.safeParse(value);
    if (!account.success || !account.data) return "";
    return byKey.get(accountKey(account.data)) ?? account.data;
  });
}

export function setAccountLabel(draft: SupplierSettings, account: string, label: string) {
  if (!account) return;
  const labels = { ...draft.bankAccountLabels };
  if (label.trim()) labels[account] = label;
  else delete labels[account];
  draft.bankAccountLabels = labels;
}

export function validateSupplier(input: SupplierSettings, saved: SupplierSettings) {
  const minimumNumber = saved.nextNumber;
  const labelKeys = labelAccounts(input, saved);
  const labels = input.bankAccountLabels;
  const parsed = supplierSettings.safeParse({
    ...input,
    bankAccountLabels:
      labels &&
      Object.fromEntries(
        labelKeys.filter((key) => Object.hasOwn(labels, key)).map((key) => [key, labels[key]])
      ),
  });
  const errors: Partial<Record<keyof SupplierSettings, string>> = {};
  const accountErrors: Record<number, string> = {};
  const labelErrors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof SupplierSettings;
      errors[field] = messages[field] ?? "Zkontrolujte zadanou hodnotu.";
      if (field === "additionalBankAccounts" && typeof issue.path[1] === "number") {
        accountErrors[issue.path[1]] = bankAccountError;
      }
      if (field === "bankAccountLabels" && typeof issue.path[1] === "string")
        labelErrors[issue.path[1]] = messages.bankAccountLabels!;
    }
    if (errors.additionalBankAccounts) {
      const seen = new Set([input.bankAccount.trim()]);
      input.additionalBankAccounts.forEach((value, index) => {
        const account = value.trim();
        if (account && seen.has(account)) accountErrors[index] = "Tento účet už máte zadaný.";
        seen.add(account);
      });
    }
  }
  if (parsed.success) {
    const { issues, accounts } = checkSupplierWrite(parsed.data, saved);
    Object.assign(parsed.data, accounts);
    for (const { field, code } of issues) {
      const accountError =
        code === "duplicate_bank_account"
          ? "Tento účet už máte zadaný."
          : "Zkontrolujte předčíslí, číslo účtu a kód banky. Číslo účtu neprošlo kontrolou.";
      if (field === "bankAccount") errors.bankAccount = accountError;
      else if (field === "numberPrefix")
        errors.numberPrefix = "Odstraňte nepovolený znak z předpony.";
      else {
        errors.additionalBankAccounts = accountError;
        accountErrors[Number(field.split(".")[1])] = accountError;
      }
    }
  }
  if (input.nextNumber < minimumNumber && !errors.nextNumber) {
    errors.nextNumber = `Číselnou řadu nelze vrátit zpět. Zadejte alespoň ${minimumNumber}.`;
  }
  return {
    errors,
    accountErrors,
    labelErrors,
    labelKeys,
    value: Object.keys(errors).length ? undefined : parsed.data,
  };
}

export function setDefaultBankAccount(draft: SupplierSettings, index: number) {
  const account = draft.additionalBankAccounts[index];
  if (!account?.trim()) return;
  if (draft.bankAccount.trim()) draft.additionalBankAccounts[index] = draft.bankAccount;
  else draft.additionalBankAccounts.splice(index, 1);
  draft.bankAccount = account;
}

export function addressError(slug: string) {
  const address = slug.trim();
  return address.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(address)
    ? ""
    : "Zadejte nejvýše 64 znaků. Pomlčky mohou být jen mezi slovy.";
}

export const saveErrors = {
  duplicate: "Tato adresa je už obsazená. Zvolte jinou.",
  invalid_avatar: "Fotku se nepodařilo načíst. Vyberte obrázek JPG, PNG nebo WebP do 16 Mpx.",
  not_found: "Záznam už není dostupný.",
  conflict: "Údaje ve formuláři už nejsou aktuální. Před další úpravou načtěte aktuální verzi.",
  access_denied: "Nemáte oprávnění k úpravě tohoto profilu.",
  rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
  invalid_input: "Zkontrolujte zadané údaje.",
  invalid_logo: "Obrázek se nepodařilo zpracovat. Vyberte jiný obrázek.",
  storage: "Obrázek se nepodařilo uložit. Zkuste to znovu za chvíli.",
  network: "Uložení se nezdařilo. Zkontrolujte připojení a zkuste to znovu.",
};
