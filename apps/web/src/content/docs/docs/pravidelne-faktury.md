---
title: Pravidelné faktury
description: Jak naplánovat vystavení faktury a odeslání PDF zákazníkovi, doplnit do textu správný měsíc a pozastavit opakování.
---

Fakturujete každý měsíc stejnou službu? Cinkbot může ve zvolený den a čas vystavit očíslovanou fakturu a poslat ji zákazníkovi jako PDF. Aplikaci nemusíte mít otevřenou.

## Nastavení opakování

1. Otevřete **Faktury → Pravidelné faktury → Nová pravidelná faktura**.
2. Pojmenujte šablonu, vyberte odběratele a doplňte položky.
3. Nastavte **Kdy začít** a zvolte periodu. Pro měsíční fakturaci můžete zapnout **Vystavovat poslední den v měsíci**. Datum **Kdy skončit** je nepovinné.
4. Zkontrolujte **Odesílat PDF e-mailem**, adresu příjemce a **Čas odeslání**. Čas platí pro Prahu i po změně na letní nebo zimní čas.
5. Ověřte nejbližší termíny a částku. Přes **Náhled PDF** si můžete fakturu prohlédnout. Pak zvolte **Naplánovat odesílání**.

Začínáte dnes a zvolený čas už uplynul? Po potvrzení **Vystavit a odeslat PDF** se první faktura vystaví hned a zařadí se k odeslání. Pokud chcete doklady před odesláním kontrolovat sami, vypněte **Odesílat PDF e-mailem**. Při dnešním datu se pak faktura vystaví hned při uložení a e-mail můžete odeslat později sami.

## Jak zapnout odesílání u stávající šablony

Otevřete šablonu a zvolte **Upravit**. Zapněte **Odesílat PDF e-mailem**, zkontrolujte další termín a uložte změny. Už vystavené faktury se zpětně neposílají.

Cinkbot při každém vystavení použije aktuální e-mail [odběratele](/docs/kontakty-a-cenik). Adresu pro odpovědi nastaví vlastník v **Nastavení → Fakturační profil → E-mail na faktuře**. Předmět a zprávu upravíte v [e-mailové šabloně pro faktury](/docs/nastaveni).

## Jak ověřit odeslání

V detailu šablony otevřete doklad v části **Faktury ze šablony**. Stav odeslání a text zprávy najdete v části **E-maily**. Pokud už faktura vznikla, řešte případné potíže s odesláním přímo u ní.

Pokud před vystavením chybí třeba e-mail odběratele, Cinkbot šablonu zastaví. Doplňte chybějící údaje, zkontrolujte příští termín a šablonu znovu uložte.

## Jak do textu vložit měsíc

Do popisu položky napište třeba `Správa webu za {minule_obdobi}`. Na faktuře vystavené v březnu 2026 bude „Správa webu za únor 2026“. Pro měsíc vystavení použijte `{obdobi}`. Obě značky fungují i v úvodním textu a poznámce.

## Pozastavení nebo ukončení

V detailu šablony zvolte **Pozastavit**. Při obnovení Cinkbot vynechá uplynulé dny. Dnešní termín ještě platí. Smazáním šablony zastavíte další vystavování. Vystavené doklady zůstanou uložené a zprávy čekající na odeslání se nezruší.
