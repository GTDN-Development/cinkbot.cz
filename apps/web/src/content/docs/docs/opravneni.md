---
title: Oprávnění a odpojení agenta
description: Jak agentovi povolit jen potřebné činnosti, změnit přístup k fakturám a odpojit konkrétní aplikaci.
---

Každé [propojení](/docs/pripojeni) platí pro jeden fakturační profil. Agent může dělat jen to, co povolíte a co dovoluje [vaše role v týmu](/docs/tym-a-pristupy). Údaje, které agent načte, může zpracovat jeho poskytovatel.

## Jak omezit přístup

Rozbalte jednotlivé skupiny oprávnění a nechte zapnuté jen potřebné činnosti. Předvolba **Jen čtení** zapne všechna dostupná oprávnění ke čtení. Mohou mezi ně patřit i interní poznámky a historie e-mailů.

- **Přehled** (`dashboard:read`) zahrnuje součty za vybrané období, aktuální dluhy, splatnosti, poslední faktury a jména zákazníků.
- **Upozornění** (`notifications:read`) zahrnují čísla faktur, nedoplatky po upomínce, chyby doručení, potíže s pravidelnými fakturami a stav přečtení. Toto oprávnění nezahrnuje bankovní avíza ani předvolby souhrnu.
- **Fakturační profil** (`supplier:read`) může zpřístupnit jen vlastník. Spolu s `invoice:read` umožní [ověřit dopad změny režimu DPH](/docs/nastaveni#údaje-dodavatele-a-účty). K uložení změny potřebuje agent navíc `supplier:write`.
- **Kontakty a ceník** (`directory:read`) zahrnují také poznámky u kontaktů. Ke změně e-mailu, na který chodí pravidelné faktury, potřebuje agent vedle zápisu do kontaktů i `invoice:send`.
- **Čtení faktur** (`invoice:read`) dovoluje i [export dokladů](/docs/ucetni). Spolu s `directory:read` umožní seřadit kontakty podle obratu a dluhu.
- **Čtení úhrad** (`invoice:payments:read`) zpřístupní jednotlivé platby včetně poznámek a zrušených záznamů. Pro [součet a rozpis pohybů za období](/docs/agenti#které-platby-tvoří-součet) potřebuje agent také `invoice:read`.
- **Zápis faktur** (`invoice:write`) dovoluje ukládat koncepty i vystavovat faktury bez dalšího potvrzení v Cinkbotu.
- **Zápis úhrad** (`invoice:payments:write`) umožní zapsat nebo zrušit úhradu v Cinkbotu. Peníze se tím nepřevádějí.
- **Opravy faktur** (`invoice:corrections:write`) dovolí upravit i částku nebo bankovní účet na vystavené faktuře.
- **Pravidelné faktury** (`invoice:recurring:write`) umožní naplánovat vystavování. Pro automatické odesílání PDF povolte také `invoice:send`.
- **Odesílání** povolujete zvlášť pro faktury (`invoice:send`) a upomínky (`invoice:remind`). Agent může zprávu připravit a odeslat bez dalšího potvrzení v Cinkbotu i na jinou adresu, než má odběratel u kontaktu.

Přístup platí 15 minut. Volba **Přístup na pozadí** umožní aplikaci obnovovat si ho bez dalšího přihlášení.

## Nastavení a potvrzování změn

Pro změny v těchto oblastech povolte čtení i zápis. Původní propojení získají nová oprávnění až při dalším souhlasu.

- **Nastavení faktur** (`settings:read`, `settings:write`) může vlastník použít pro [náhled a změnu číslování, vzhledu a účetních údajů](/docs/nastaveni#jak-nastavení-změnit-přes-agenta). Uložení může proběhnout přímo přes agenta.
- **Moje předvolby** (`preferences:read`, `preferences:write`) zahrnují volbu ranního souhrnu, výchozí vzhled a období přehledů v tomto profilu. Přednost mají vaše volby v konkrétním prohlížeči a otevřené odkazy.
- **Banka** (`bank:read`, `bank:write`) umožní vlastníkovi zkontrolovat účty a navrhnout změnu účtů či příjmu avíz. Adresy pro přeposílání avíz, zůstatky a jednotlivá avíza zůstávají v aplikaci.
- **Tým** (`team:read`, `team:write`) umožní vlastníkovi zobrazit členy a pozvánky, navrhnout pozvání, změnu role, odebrání člena nebo zrušení pozvánky.
- **Moje propojení** (`security:read`, `security:write`) umožní zobrazit vlastní propojení, navrhnout jejich odpojení nebo upravit přístup v mezích původního souhlasu.

U banky, týmu a propojení agent vytvoří žádost s platností 15 minut. Otevřete odkaz na své instalaci Cinkbotu a zkontrolujte profil, aplikaci a přesný obsah změny. Vyberte **Zamítnout** nebo změnu potvrďte heslem přímo v Cinkbotu. Heslo do chatu nepatří. Když se údaje mezitím změní, vyžádejte si nový návrh.

## Změna oprávnění

V **Nastavení → Moje propojení** otevřete u aplikace **Oprávnění**. Upravte výběr, zvolte **Uložit změny** a v aplikaci obnovte seznam nástrojů. Nová oprávnění i změna přístupu na pozadí vyžadují nové připojení.

Pokud jste při připojení nepovolili čtení upozornění, připojte aplikaci znovu a vyberte **Číst moje upozornění k fakturám**. Starším propojením se přístup nerozšíří automaticky.

## Jak odpojit agenta

V **Nastavení → Moje propojení** zvolte u konkrétního propojení **Odebrat přístup** a potvrďte. Ostatní propojení zůstanou aktivní. [Pravidelné faktury](/docs/pravidelne-faktury), které agent nastavil, se dál vystavují a při zapnutém odesílání i posílají. Pozastavíte je v Cinkbotu v části **Faktury → Pravidelné faktury**.
