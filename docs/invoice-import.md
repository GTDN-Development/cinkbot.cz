# Přenos historických faktur přes MCP

## Před první dávkou

1. V klientovi připoj `https://app.cinkbot.cz/mcp` a vyber správný fakturační profil. Zkontroluj IČO. Pokud chceš oddělené přehledy pro více dodavatelů, použij pro každého vlastní profil. Změna údajů na dokladu ho do jiného profilu nepřesune.
2. Pro založení dokladů povol vystavování faktur a čtení kontaktů. Pro zakládání odběratelů nebo zápis úhrad povol i příslušné zápisy. **Doplnit čtení pro import** přidá chybějící čtení faktur, úhrad a přehledu. K opravě už vystavené faktury je třeba oprávnění **Opravovat vystavené faktury**. Pro delší dávky lze povolit **Přístup na pozadí**. Odesílání e-mailů může zůstat vypnuté.
3. Po změně oprávnění obnov v klientovi seznam nástrojů. Pokud chybí `list_invoices`, `read_invoice`, `export_invoices`, `list_invoice_payments` nebo `read_dashboard`, zkontroluj dané připojení v **Nastavení → Moje propojení** a připoj aplikaci znovu s potřebnými právy. Samotný zápis čtení nezahrnuje.
4. Nejdřív porovnej dosavadní faktury s původním exportem. Doklady dříve založené přes `issue_invoice` nemají zdrojové ID. Zkontroluj je podle odběratele, data, částky a VS, i když se číslo změnilo. Už přenesené doklady znovu nezakládej.

## Postup pro agenta

- Před zápisem vyhledej fakturu přes `list_invoices` se stejnou dvojicí `source` a `externalId`. Pro více účtů v jednom profilu zvol pro každý účet stálé vlastní označení zdroje.
- Vezmi kostru z `prepare_invoice` a vazbu na odběratele z `read_invoice_sources`. Zachovej identifikátory a verze v Cinkbotu. Do `invoice.customer.fields` a `invoice.supplier.fields` zapiš skutečné historické údaje. Vyplň původní data, způsob platby a položky. Ruční položky mají vlastní UUID a obě vazby na ceník nastavené na `null`.
- Pro dřívější bankovní účet nejprve ověř `list_invoice_bank_accounts`. Chybějící účet může vlastník přidat jako další účet v profilu. Při nejasnostech fakturu odlož. Zástupná hodnota `SKUPINOVE_DPH` u odběratele se na dokladu nezobrazí jako DIČ.
- Zavolej `import_invoice` pro každý doklad zvlášť. Příklad předpokládá připravený objekt `invoice`, který obsahuje také ID profilu. Ulož si oba vygenerované identifikátory před odesláním požadavku.

```js
const request = {
  id: crypto.randomUUID(),
  requestId: crypto.randomUUID(),
  source: "legacy-crm",
  externalId: "12345",
  numbering: "original",
  number: "FB20250001",
  variableSymbol: "0000123456",
  tags: [{ name: "migrace", color: "#2563eb" }],
  expectedGrossHalere: 121000,
  invoice,
};
```

- Při `original` je povinné původní číslo. Číselné mezery zůstanou zachované. Bez VS se uloží prázdný symbol. Číslo ve stejném formátu jako aktivní řada posune její další číslo za nejvyšší shodné pořadí.
- Při `automatic` vynech pole `number`. Vynechaný VS se řídí profilem. V obou režimech lze zadat řetězec s 1 až 10 číslicemi nebo výslovně `null`.
- Částka `expectedGrossHalere` je volitelná kontrola celkového součtu v haléřích. Při rozdílu se nic neuloží. Při přerušeném spojení opakuj přesně stejný požadavek. Při konfliktu nebo duplicitě ověř již uložený doklad.
- Import neodesílá e-mail a sám nezapisuje úhrady. Pro zaplacené faktury porovnej `list_invoice_payments` s historií plateb a přes `record_invoice_payment` přenes jen chybějící platby se skutečným datem. Nakonec porovnej počty a součty přes `export_invoices` s filtry `from`, `to` a `tag`.

## Opravy a štítky

V detailu faktury vyber **Dodavatel → Opravit údaje dodavatele**. Pro více dokladů otevři **Nastavení → Fakturační profil → Hromadná oprava faktur**, zvol období, číslo nebo štítek a možnost **Vlastní údaje**. Zkontroluj **Náhled změn**, vyber až 50 faktur a potvrď. Oprava zachová profil, adresář, čísla, VS, bankovní účet, režim DPH i předchozí verze. Uzamčené doklady, dobropisy, storna a doklady s navázaným dobropisem nebo stornem se přeskočí.

Pro jeden doklad lze použít i `correct_invoice_billing` s `id`, `version`, novým `requestId` a pouze měněnými poli, například `supplier: { ico: "12345678" }` nebo `customer: { street: "Původní 12" }`.

V seznamu faktur označ doklady a klikni na **Štítky**. Zadej název a vyber barvu nebo zaškrtni existující štítek. Štítek lze použít i jako filtr pro export. MCP nabízí `list_invoice_tags` a `update_invoice_tags` s poli `ids` (až 100 dokladů), `add` (názvy a volitelně barvy) a `remove` (názvy). Štítky nemění verzi faktury a netisknou se na PDF.
