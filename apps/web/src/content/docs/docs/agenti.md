---
title: Fakturace v chatu
description: Jak v chatu porovnat fakturaci s úhradami, projít jednotlivé platby a upozornění, vystavit fakturu nebo připravit upomínku.
---

V prohlížeči zvládnete celou fakturaci i bez AI. Pokud raději pracujete v chatu, [připojte svého agenta](/docs/pripojeni). Přes protokol MCP pak může pracovat se stejnými doklady, které vidíte v Cinkbotu. Rozsah přístupu určíte vy.

## Kolik mi ještě dluží?

> Kolik mi zákazníci celkem dluží a kolik z toho už je po splatnosti?

Pro první dotaz stačí povolit **Číst přehled fakturace**. Nástroj `read_dashboard` vrátí zůstatky za všechny roky podle úhrad zapsaných v Cinkbotu. Částky dostane agent v haléřích.

## Kolik jsem vyfakturoval a kolik mi přišlo?

> Za minulý měsíc mi porovnej fakturaci s přijatými úhradami. Kterým pěti zákazníkům jsem vyfakturoval nejvíc?

Na to stačí stejné oprávnění. Pro porovnání s aplikací zvolte v **Přehledu** stejné období jako v dotazu. Bez zadání období počítá agent od 1. ledna do dneška. Můžete uvést i dvě přesná data nebo požádat o celou historii. V aplikaci najdete volbu **Vlastní období** v přehledu, u souhrnu faktur, v žebříčku kontaktů i v detailu kontaktu. Každá obrazovka si pamatuje vlastní volbu.

Do **Vyfakturováno** se doklad započte podle data vystavení. Dobropisy a storna částku snižují. U **Přijatých úhrad** rozhoduje datum platby. Když zákazník v únoru zaplatí lednovou fakturu, únorový přehled zahrne platbu. Vratky se odečtou a zrušené úhrady se vynechají.

Volba období nemění aktuální dluhy ani **Poslední faktury**. Těchto pět dokladů řadí Cinkbot podle data vystavení, i když jste starší fakturu doplnili teprve dnes.

## Které platby tvoří součet?

> Vypiš všechny úhrady a vratky za minulý měsíc. U každé uveď datum, částku a číslo faktury. Ověř, že součet sedí s přehledem.

Povolte [čtení faktur a jednotlivých úhrad](/docs/opravneni). Agent získá součet přes `read_invoice_activity` a rozpis přes `read_invoice_activity_rows`. Stejně si můžete vyžádat i seznam vystavených dokladů včetně dobropisů. Oba dotazy lze omezit na konkrétního odběratele, štítek, hledaný výraz nebo aktuální stav faktury.

## Co vyžaduje mou pozornost?

> Kolik mám nepřečtených upozornění? Vypiš mi faktury, které zůstaly nezaplacené i po upomínce.

Povolte **Číst moje upozornění k fakturám**. Nástroj `count_notifications` spočítá nepřečtená upozornění. Přes `list_notifications` agent najde i potíže s doručením e-mailů a pozastavená vystavení pravidelných faktur. Vyřešené případy ze seznamu zmizí. Dotaz v chatu ponechá stav přečtení beze změny.

## Vystavení faktury

> Vystav Studiu Lístek fakturu na 8 000 Kč za focení. Zatím ji neposílej.

Použijte název [uloženého zákazníka](/docs/kontakty-a-cenik). Pokud jste plátci DPH, doplňte sazbu a upřesněte, zda je cena s daní. Agent načte nastavení přes `prepare_invoice`, údaje odběratele přes `read_invoice_sources` a v náhledu `preview_invoice` zjistí, které údaje ještě chybí. Jakmile je doplníte, může fakturu vystavit přes `issue_invoice`.

Potřebuje čtení kontaktů a zápis faktur. Odeslání e-mailem má [samostatné oprávnění](/docs/opravneni).

## Kopie faktury do konceptů

> Zkopíruj fakturu 2026-028 do konceptů. Nic nevystavuj ani neposílej.

Doplňte číslo své faktury. Agent potřebuje číst kontakty a faktury a mít povolený zápis faktur. Nástroj `prepare_invoice_copy` připraví kopii, `save_invoice_draft` ji uloží. V [konceptu](/docs/faktury) zkontrolujte odběratele, splatnost a částky. Nové číslo dostane až při vystavení.

## Návrh upomínky v chatu

> Najdi fakturu 2026-026. Pokud je po splatnosti, napiš mi sem krátkou upomínku na zbývající částku.

Na návrh textu v chatu stačí čtení faktur (`list_invoice_summaries` pro vyhledání a `read_invoice` pro detail). Před [odesláním upomínky](/docs/uhrady-a-upominky) ověřte, zda mezitím nepřišla platba. Odesílání můžete nechat v [oprávněních agenta](/docs/opravneni) vypnuté.
