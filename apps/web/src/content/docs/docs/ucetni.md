---
title: Podklady pro účetní
description: Jak stáhnout přehled v CSV, faktury v PDF a soubory ISDOC za minulý měsíc nebo jen pro vybrané doklady.
---

Účetní můžete poslat jeden ZIP nebo ji [pozvat do týmu](/docs/tym-a-pristupy), aby si podklady stáhla sama. Export zahrnuje vystavené doklady včetně dobropisů a storen. Koncepty zůstanou stranou.

## Jak stáhnout doklady za minulý měsíc

1. Otevřete **Faktury → Exportovat**. Na telefonu hledejte ikonu stažení.
2. Bez filtrů zvolte **Období → Minulý měsíc**. Pokud máte zapnuté filtry, stačí kliknout na **Všechny faktury za minulý měsíc**. Filtry se zruší jen pro tento export.
3. V poli **Podle data** zvolte **Vystavení** nebo **DUZP**. U faktur bez data uskutečnění zdanitelného plnění použije Cinkbot datum vystavení.
4. Vyberte formát **Podklady pro účetní (ZIP)**. Ověřte počet dokladů a celkovou částku, potom zvolte **Stáhnout ZIP**.

V archivu najdete přehled `prehled.csv` pro Excel, jednotlivá PDF a samostatné soubory ISDOC pro import do účetního programu.

## Co se změnilo od posledního exportu?

Zvolte stejné období i stejný typ data jako minule a zrušte filtry. V části **Změny od posledního úplného exportu** uvidíte nové a opravené doklady i ty, které po změně data spadají mimo období. Změny úhrad se tu nezobrazují.

Srovnání se pro celý tým aktualizuje po úspěšném exportu všech vystavených dokladů za dané období v aplikaci. Export výběru, stažení přes API ani dotaz agenta toto srovnání neovlivní.

## Co když je dokladů víc než 100?

Do jednoho balíčku pro účetní se vejde až 100 dokladů. Delší období rozdělte na kratší úseky. Samostatně můžete stáhnout ISDOC až pro 1 000 dokladů nebo CSV až pro 5 000 dokladů.

## Jak stáhnout jen vybrané faktury

V seznamu zaškrtněte doklady na jedné stránce. Zvolte **Hromadné akce → Exportovat výběr**, ověřte čísla faktur a vyberte formát.

## Jak zamknout zkontrolovaný doklad

Vlastník nebo účetní může v detailu faktury zvolit **Zamknout doklad**. Na zamčenou fakturu lze dál [zapisovat úhrady](/docs/uhrady-a-upominky) a přidávat interní poznámky.

## Jak získat soubory přes agenta

S oprávněním `invoice:read` může vzdálený agent stáhnout jednotlivé PDF pomocí `download_invoice_pdf`. Pro účetní export si nejprve vyžádá náhled `preview_accounting_export` a použije stejný výběr a hodnotu `snapshot` v `download_invoice_export`. Na výběr má PDF, ISDOC, CSV, CSV pro Excel a balíček pro účetní.

Soubor se předává přímo v odpovědi MCP. Klient musí umět otevřít vložené soubory. U souborů nad 4 MiB zmenšete výběr nebo použijte aplikaci či REST. Stažení agentem nezmění výchozí export pro porovnání změn v Cinkbotu.
