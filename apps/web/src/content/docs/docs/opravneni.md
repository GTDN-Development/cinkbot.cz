---
title: Oprávnění a odpojení agenta
description: Jak agentovi povolit jen potřebné činnosti, změnit přístup k fakturám a odpojit konkrétní aplikaci.
---

Každé [propojení](/docs/pripojeni) platí pro jeden fakturační profil. Agent může dělat jen to, co povolíte a co dovoluje [vaše role v týmu](/docs/tym-a-pristupy). Údaje, které agent načte, může zpracovat jeho poskytovatel.

## Jak omezit přístup

Rozbalte jednotlivé skupiny oprávnění a nechte zapnuté jen potřebné činnosti. Předvolba **Jen čtení** zapne všechna dostupná oprávnění ke čtení. Mohou mezi ně patřit i interní poznámky a historie e-mailů.

- **Přehled** (`dashboard:read`) zahrnuje součty za vybrané období, aktuální dluhy, splatnosti, poslední faktury a jména zákazníků.
- **Upozornění** (`notifications:read`) zahrnují čísla faktur, nedoplatky po upomínce, chyby doručení, potíže s pravidelnými fakturami a stav přečtení. Bankovní avíza ani nastavení ranního souhrnu agent neuvidí.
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

## Změna oprávnění

V **Nastavení → Moje propojení** otevřete u aplikace **Oprávnění**. Upravte výběr, zvolte **Uložit změny** a v aplikaci obnovte seznam nástrojů. Nová oprávnění i změna přístupu na pozadí vyžadují nové připojení.

Pokud jste při připojení nepovolili čtení upozornění, připojte aplikaci znovu a vyberte **Číst moje upozornění k fakturám**. Starším propojením se přístup nerozšíří automaticky.

## Jak odpojit agenta

V **Nastavení → Moje propojení** zvolte u konkrétního propojení **Odebrat přístup** a potvrďte. Ostatní propojení zůstanou aktivní. [Pravidelné faktury](/docs/pravidelne-faktury), které agent nastavil, se dál vystavují a při zapnutém odesílání i posílají. Pozastavíte je v Cinkbotu v části **Faktury → Pravidelné faktury**.
