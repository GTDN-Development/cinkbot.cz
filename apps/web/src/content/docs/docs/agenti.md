---
title: Fakturace v chatu
description: Jak se v chatu zeptat na nezaplacené faktury, připravit kopii dokladu nebo napsat upomínku.
---

V prohlížeči zvládnete celou fakturaci i bez AI. Pokud raději pracujete v chatu, [připojte svého agenta](/docs/pripojeni). Přes protokol MCP pak může pracovat se stejnými doklady, které vidíte v Cinkbotu. Rozsah přístupu určíte vy.

## Kolik mi ještě dluží?

> Kolik mi zákazníci celkem dluží a kolik z toho už je po splatnosti?

Pro první dotaz stačí povolit **Číst přehled fakturace**. Nástroj `read_dashboard` vrátí zůstatky za všechny roky podle úhrad zapsaných v Cinkbotu. Částky dostane agent v haléřích.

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
