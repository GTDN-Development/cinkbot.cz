import type { View } from "../navigation.ts";

type Section = { id: string; label: string; keywords: string; searchOnly?: boolean };

// Use the same destinations for the settings menu and the command palette.
const sections: Partial<Record<View, Section[]>> = {
  supplier: [
    {
      id: "dodavatel",
      label: "Fakturační údaje",
      keywords:
        "dodavatel IČO jméno firma sídlo ulice obec PSČ rejstřík e-mail na faktuře telefon ARES",
    },
    { id: "dph", label: "Režim DPH", keywords: "DIČ plátce DPH neplátce identifikovaná osoba" },
    {
      id: "fakturacni-profil",
      label: "Profil v aplikaci",
      keywords: "adresa profilu obrázek barva profilu avatar",
    },
    {
      id: "opravy",
      label: "Hromadná oprava",
      keywords: "opravy vystavených faktur",
      searchOnly: true,
    },
  ],
  defaults: [
    {
      id: "vychozi",
      label: "Výchozí hodnoty",
      keywords: "splatnost jednotka způsob úhrady úvodní text",
    },
    {
      id: "cislovani",
      label: "Číslování faktur",
      keywords: "číselná řada číselné řady variabilní symbol číslo faktury pořadí",
    },
    {
      id: "sablony",
      label: "E-mailové šablony",
      keywords: "šablona e-mailu šablony e-mailů emaily předmět e-mailu",
    },
    { id: "upominky", label: "Šablona upomínky", keywords: "upomínka upomínky", searchOnly: true },
  ],
  bank: [
    {
      id: "aviza",
      label: "Bankovní avíza",
      keywords: "automatické párování plateb avízo",
      searchOnly: true,
    },
  ],
  accounting: [
    {
      id: "export",
      label: "Výchozí formát exportu",
      keywords: "podklady pro účetní ISDOC CSV Excel ZIP",
    },
    {
      id: "evidence",
      label: "Způsob evidence",
      keywords: "paušální daň paušální režim pásmo paušální výdaje daňová evidence",
    },
  ],
  account: [
    { id: "heslo", label: "Změna hesla", keywords: "heslo hesla změnit heslo", searchOnly: true },
  ],
};

export function settingsSections(view: View) {
  return sections[view] ?? [];
}
