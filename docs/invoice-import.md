# Přenos historických faktur přes MCP

## Před první dávkou

1. V klientovi připoj `https://app.cinkbot.cz/mcp` a vyber správný fakturační profil. Zkontroluj IČO. Pokud chceš oddělené přehledy pro více dodavatelů, použij pro každého vlastní profil. Změna údajů na dokladu ho do jiného profilu nepřesune.
2. Předvolba **Import dat** zapne čtení a zápis kontaktů, faktur a úhrad a čtení přehledu. Vypne odesílání a opravy. Pokud si práva vybíráš jednotlivě, pro založení dokladů povol vystavování faktur a čtení kontaktů. Pro zakládání odběratelů nebo zápis úhrad povol i příslušné zápisy. **Doplnit čtení pro import** přidá chybějící čtení faktur, úhrad a přehledu. K opravě už vystavené faktury je třeba oprávnění **Opravovat vystavené faktury**. Pro delší dávky lze povolit **Přístup na pozadí**. Odesílání e-mailů může zůstat vypnuté.
3. U existujícího propojení otevři **Nastavení → Moje propojení → Oprávnění**. Podle krátkého ID a posledního použití ověř, že upravuješ správné propojení. Dříve schválené činnosti můžeš vypnout a znovu zapnout. Potom v klientovi obnov seznam nástrojů (`tools/list`). Pokud potřebné čtení nebylo součástí původního souhlasu nebo chceš změnit přístup na pozadí, připoj aplikaci znovu. Samotný zápis čtení nezahrnuje.
4. Nejdřív porovnej dosavadní faktury s původním exportem. Doklady dříve založené přes `issue_invoice` nemají zdrojové ID. Zkontroluj je podle odběratele, data, částky a VS, i když se číslo změnilo. Už přenesené doklady znovu nezakládej.

## Postup pro agenta

- Před zápisem vyhledej fakturu přes `list_invoices` se stejnou dvojicí `source` a `externalId`. Pro každý zdrojový účet zvol stálé označení. Pokud už jsi část dokladů přenesl, zachovej původní hodnotu `source`. Změna štítku nemění identitu dokladu.
- Vezmi kostru z `prepare_invoice` a vazbu na odběratele z `read_invoice_sources`. Zachovej identifikátory a verze v Cinkbotu. Do `invoice.customer.fields` a `invoice.supplier.fields` zapiš skutečné historické údaje. Vyplň původní data, způsob platby a položky. Ruční položky mají vlastní UUID a obě vazby na ceník nastavené na `null`.
- Účet vytištěný na původní faktuře ulož do `invoice.supplier.fields.bankAccount` ve tvaru `123456/0800` nebo s předčíslím. Nastav `invoice.bankAccountOverride: null`. Při importu může být účet mimo dnešní profil. Zůstane jen na dokladu. Pokud účet neznáš, u převodu ho nejprve ověř v originálu. Nová faktura i duplikát začnou s výchozím účtem profilu.
- Slevu nebo zaokrouhlení přenes jako samostatnou položku s původním popisem, kladným množstvím a záporným `priceHalere`. Při zaokrouhlení −0,44 Kč použij `quantity: "1"`, `priceHalere: -44` a původní sazbu DPH. U procentní slevy předej její skutečnou částku v haléřích. Po odečtení musí zůstat kladná částka bez daně a celková DPH alespoň nula. Doklady se záporným řádkem lze opravit, ale zatím k nim nelze vydat dobropis ani storno.
- Zástupná hodnota `SKUPINOVE_DPH` u odběratele se na dokladu nezobrazí jako DIČ.
- Připrav samostatný požadavek pro každý doklad. Příklad předpokládá objekt `invoice`, který obsahuje také ID profilu. Ulož si oba vygenerované identifikátory před odesláním požadavku.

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

Nejdřív zavolej `preview_invoice_import(request)` s oprávněními `invoice:read` a `invoice:write`. Ověř v náhledu číslo, VS (`symbol`), účet a součet `totals.grossHalere`. Náhled kontroluje i duplicity, žádné číslo nerezervuje a nevytváří doklad ani štítky. Po kontrole pošli stejný požadavek do `import_invoice`. Při automatickém číslování se číslo může do té doby změnit.

- Při `original` je povinné původní číslo. Číselné mezery zůstanou zachované. Bez VS se uloží prázdný symbol. Číslo ve stejném formátu jako aktivní řada posune její další číslo za nejvyšší shodné pořadí.
- Při `automatic` vynech pole `number`. Vynechaný VS se řídí profilem. V obou režimech lze zadat řetězec s 1 až 10 číslicemi nebo výslovně `null`.
- Částka `expectedGrossHalere` je volitelná kontrola celkového součtu v haléřích. Při rozdílu se nic neuloží. Při přerušeném spojení opakuj přesně stejný požadavek. Při konfliktu nebo duplicitě ověř již uložený doklad.
- Import neodesílá e-mail a sám nezapisuje úhrady. Pro zaplacené faktury porovnej `list_invoice_payments` s historií plateb a přes `record_invoice_payment` přenes jen chybějící platby se skutečným datem. Nakonec porovnej počty a součty přes `export_invoices` s filtry `from`, `to` a `tag`.

## Kontrola přenosu

Pro kontrolu součtů stačí `list_invoice_summaries`. Použij `status: "issued"` a filtr `tag` společný všem dávkám. Výsledek `issuedSummary` zahrnuje všechny stránky. Stačí si vyžádat jednu položku přes `limit: 1`. Pokud první část vznikla běžným vystavením, filtr `source` ji nezahrne.

- `count` počítá vystavené doklady včetně storen a dobropisů.
- `grossHalere` je částka včetně daně. Dobropisy a storna ve výběru ji snižují.
- `paymentCount` počítá příchozí platby a `refundCount` vratky u původních faktur ve výběru. Zrušené záznamy se do počtů nezahrnou.
- `paidHalere` je součet úhrad po odečtení vratek. Zrušené záznamy se nezapočítají.
- `outstandingHalere` počítá zbývající dluh po zohlednění úhrad i dobropisů. Přeplatek na jedné faktuře nesnižuje dluh na druhé.

Částky jsou přesné řetězce v haléřích. Ve webovém přehledu porovnej čtyři karty nad seznamem faktur. Zahrnují všechny stránky podle aktivních filtrů. Pro kontrolu celé migrace nejprve zruš filtry. Při nesrovnalosti zkontroluj jednotlivé platby na dané faktuře přes `list_invoice_payments`. Při opakování importu vždy použij stejné identifikátory a stejné hodnoty.

## Profil pro nové faktury

Vlastník může přes `read_billing_profile` načíst současné údaje a `version`. Po kontrole použij `update_billing_profile` s touto verzí a pouze měněnými poli, například `changes: { city: "Plzeň" }`. Oprávnění `supplier:read` i `supplier:write` musí být výslovně povolená. Staré připojení je samo nezíská. Pokud se verze změnila, znovu načti stav a porovnej ho s požadovanými změnami.

Změna platí i pro další pravidelné faktury. Po změně režimu DPH ověř šablony. E-mail dodavatele slouží i pro odpovědi. Bankovní účty a číselné řady spravuj na webu. Koncepty a vystavené doklady se při změně profilu nepřepíšou.

## Opravy a štítky

Pro jedinou fakturu vyber v jejím detailu **Dodavatel → Opravit údaje dodavatele**. Uprav jen to, co se má na dokladu změnit.

Pro více dokladů otevři **Nastavení → Fakturační profil → Hromadná oprava faktur**. Zkontroluj vyplněné údaje z profilu a nastav **Vystaveno od (včetně)**. Pro starší faktury přepiš dnešní datum. Otevři **Náhled změn**, zkontroluj výběr a potvrď až 50 oprav najednou.

V nabídce **Další možnosti** můžeš vybrat jednotlivá pole, zadat **Vlastní údaje** nebo omezit výběr podle období, čísla či štítku.

Oprava fakturačních údajů zachová profil, adresář, čísla dokladů, VS, bankovní účet, režim DPH i předchozí verze. Zamčené doklady, dobropisy, storna a doklady s navázaným dobropisem nebo stornem se přeskočí.

Hromadnou opravu dodavatele může vlastník zkontrolovat přes `preview_bulk_supplier_corrections` s oprávněními `supplier:read` a `invoice:read`. Začni například s `{ from: "2025-01-01", tag: "migrace", fields: ["city"], offset: 0 }`. Vynech položky s vyplněným `excluded`. Po kontrole pošli do `apply_bulk_supplier_corrections` stejný výběr bez `offset`, hodnotu `supplierVersion` z náhledu a pole `selected` s `id`, `version` a `lockVersion` každého schváleného dokladu. Zápis navíc vyžaduje `invoice:corrections:write`.

Pro jeden doklad lze použít i `correct_invoice_billing` s `id`, `version`, novým `requestId` a pouze měněnými poli, například `supplier: { ico: "12345678" }` nebo `customer: { street: "Původní 12" }`.

V seznamu faktur otevři **Všechny štítky**. Napiš název a zvol **Nový štítek** nebo použij tužku vedle existujícího štítku. Název a barva se mění v celém profilu. Nepoužitý štítek tu můžeš smazat.

Pro přiřazení klikni na štítek ve sloupci nebo otevři **… → Štítky**. Pro více dokladů je označ na stránce a vyber **Hromadné akce → Štítky**. Zaškrtnutí se ukládá hned. Pomlčka s počtem znamená, že štítek má jen část výběru. Prvním kliknutím ho přidáš všem vybraným dokladům, dalším ho všem odebereš. Ostatní štítky zůstanou beze změny. Štítky lze použít i jako filtr pro export. Nemění verzi faktury a netisknou se na PDF.

Přes MCP načti štítky pomocí `list_invoice_tags`. Pomocí `update_invoice_tags` přiřaď nebo odeber štítky přes pole `ids` (až 100 dokladů), `add` (názvy a volitelně barvy) a `remove` (názvy). Pro samostatné založení použij `save_invoice_tag` s polem `tag: {name, color}`. Pro přejmenování nebo přebarvení předej v `previous` celý původní štítek ze seznamu včetně případného `paletteKey`. Nepoužitý štítek smaž přes `delete_invoice_tag` s přesnou hodnotou `tag`. Správa štítků v celém profilu vyžaduje čtení i zápis faktur.

## Hromadné akce a export výběru

Označ doklady na jedné stránce. U akcí, které se vztahují jen na část výběru, uvidíš počet dotčených dokladů. Vlastník a účetní mohou zamykat a odemykat vystavené doklady. Vlastník a fakturant mohou mazat koncepty. Vystavené doklady smazat nelze.

Přes **Hromadné akce → Exportovat výběr** zkontroluj čísla a součet vystavených dokladů a zvol formát. Výběr se nezapočítá jako úplné předání účetní. Koncepty se do souboru nedostanou.

V MCP lze do `preview_accounting_export` a `export_invoices` přidat `selected` s jednou až 100 dvojicemi `{ id, version }` z aktuálního výpisu. Zadej také `from` a `to` tak, aby období zahrnovalo celý výběr. Při stránkování zachovej výběr, filtry i `snapshot`. Pokud některý doklad chybí, změnil se nebo neodpovídá filtrům, načti výpis znovu a výběr zkontroluj.

## Jak opravit účet dodavatele na uhrazených fakturách

Jako vlastník otevři **Nastavení → Fakturační profil → Hromadná oprava faktur**. V nabídce **Další možnosti** zvol **Opravit původní účet**. Vyber faktury se stejným cílovým účtem. Pro jedinou fakturu zadej její číslo. Zkontroluj předčíslí, číslo účtu i kód banky. Kontrola formátu a kontrolního součtu českého účtu neověřuje jeho vlastníka.

Účet se opravuje samostatně. V náhledu lze vybrat jen odemčené faktury s platbou převodem, plně uhrazené bez přeplatku a bez navázaného opravného dokladu. Náhled ukazuje účet skutečně uvedený na faktuře. Pokud už odpovídá originálu, doklad se přeskočí včetně případné vlastní volby účtu. Oprava uloží původní účet do `supplier.fields.bankAccount` a nastaví `bankAccountOverride` na `null`. Nezmění profil, zaznamenané úhrady ani jiné údaje faktury. Duplikát použije aktuální účet z profilu.

**Nové PDF i případný platební QR kód budou obsahovat opravený účet.** Starší verzi najdeš v historii. Zrušíš-li později úhradu, účet na faktuře zůstane opravený. Před opětovným odesláním faktury nebo upomínky ověř, kam má odběratel zaplatit.

Přes MCP použij stejná oprávnění jako pro hromadnou opravu dodavatele. Nástroj `correct_invoice_billing` účet zachová. Pro opravu účtu nejprve načti náhled a porovnej každý doklad s originálem.

```js
const vyber = {
  from: null,
  tag: "migrace",
  fields: ["bankAccount"],
  overrides: { bankAccount: puvodniUcet },
};
const nahled = await preview_bulk_supplier_corrections({ ...vyber, offset: 0 });
// schvalenaId obsahuje jen ID výslovně schválená po kontrole náhledu
const selected = nahled.items
  .filter((radek) => !radek.excluded && schvalenaId.includes(radek.id))
  .map(({ id, version, lockVersion, accountApproval }) => ({
    id,
    version,
    lockVersion,
    accountApproval,
  }));
if (selected.length) {
  await apply_bulk_supplier_corrections({
    ...vyber,
    supplierVersion: nahled.supplierVersion,
    selected,
  });
}
```

Pro další stránku zvyš `offset` o 50. Hodnota `accountApproval` patří vždy konkrétnímu řádku, výběru a změně účtu. Změna verze faktury, zámku, profilu nebo úhrad po náhledu zastaví celou dávku. Při konfliktu načti nový náhled a výběr znovu zkontroluj.

## Jak opravit čísla a VS u dříve přenesených faktur

V **Fakturách** vyber doklady a klikni na **Hromadné akce → Číslo a VS**. U jednotlivého dokladu je stejná možnost v nabídce řádku. Přes **Vložit z tabulky** můžeš vložit dva nebo tři sloupce oddělené tabulátorem nebo středníkem. První sloupec určuje současné číslo v Cinkbotu, druhý nové číslo a třetí volitelný VS. Bez třetího sloupce zůstane původní VS. Prázdný třetí sloupec ho smaže. Zkontroluj náhled před potvrzením.

Přes MCP povol **Číst faktury a koncepty** a **Opravovat vystavené faktury**. Před opravou ulož seznam jednoznačných shod. U novějších importů použij zdrojové ID, u starších porovnej odběratele, datum vystavení, částku a položky. Nespoléhej na pořadí faktur. Pokud existuje víc možností, doklad vynech. Seznam `list_invoices` se po opravách přeřadí.

1. Připrav až 50 změn. Každé `id` je UUID faktury v Cinkbotu. Číslo a VS jsou řetězce. Vynechané pole se nezmění, `variableSymbol: null` VS odstraní.
2. Zavolej `preview_invoice_renumbering` a porovnej staré a nové hodnoty s původním exportem. Pokud je `approval` prázdné, vyřeš kolize nebo vyřaď nezpůsobilé doklady. Stejný VS na více dokladech vyvolá upozornění. Prohození čísel patří do jedné dávky.
3. Po schválení zavolej `apply_invoice_renumbering` se stejným polem `changes` ve stejném pořadí a hodnotou `approval` z náhledu. Při konfliktu nebo přerušení nejdřív načti aktuální stav přes `read_invoice` a udělej nový náhled jen pro zbývající opravy.

```js
const changes = [
  { id: prvniId, number: "20210021", variableSymbol: "0000123456" },
  { id: druheId, number: "FB20250001" },
];
const nahled = await preview_invoice_renumbering({ changes });
// Až po kontrole a potvrzení všech změn
await apply_invoice_renumbering({ changes, approval: nahled.approval });
```

Původní pořadí v automatické řadě zůstane rezervované. Nová čísla odpovídající formátu řady také ovlivní příští číslo. Oprava zachová platby, štítky a ID. Nevytvoří nový doklad ani neodešle e-mail. Předchozí PDF je dostupné v historii.

## Jak převzít aktuální údaje odběratele od určitého dne

Uložením kontaktu se vystavené faktury nemění. V **Kontaktech** otevři odběratele a vyber **Aktualizovat faktury**. Zadej datum vystavení, od kterého změna platí, třeba 1. 3. 2025. Zkontroluj rozdíly v náhledu a potvrď výběr.

Přenesou se jen vyplněné údaje. V nabídce **Další možnosti** můžeš vybrat konkrétní pole a zadat i konec období. Pokud tam výslovně zaškrtneš pole označené **Vymazat údaj**, jeho hodnota se na vybraných fakturách smaže.

Pro MCP navíc povol čtení kontaktů. Nástroj `preview_customer_corrections` přijímá `customerId`, volitelné `from` a `to` ve formátu RRRR-MM-DD, `offset` pro další stránky a pole `fields` s výběrem z `name`, `ico`, `dic`, `street`, `postalCode`, `city`, `email` a `phone`. Použij ID aktivního kontaktu v Cinkbotu. Oprava se týká jen faktur propojených přímo s tímto kontaktem.

```js
const vyber = { customerId, from: "2025-03-01", fields: ["street", "city", "postalCode"] };
const nahled = await preview_customer_corrections(vyber);
// schvalenaId obsahuje jen ID výslovně vybraná po kontrole náhledu
const selected = nahled.items
  .filter((radek) => !radek.excluded && schvalenaId.includes(radek.id))
  .map(({ id, version, lockVersion }) => ({ id, version, lockVersion }));
if (selected.length) {
  await apply_customer_corrections({ ...vyber, customerVersion: nahled.customerVersion, selected });
}
```

Obě opravy zapisují nejvýše 50 faktur v jedné transakci. Pokud se doklad mezitím změní, obnov náhled. Zamčené faktury, dobropisy, storna a faktury s navázaným dobropisem nebo stornem opravovat nelze.
