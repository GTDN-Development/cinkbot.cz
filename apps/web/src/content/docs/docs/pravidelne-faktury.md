---
title: Pravidelné faktury
description: Jak nastavit opakované vystavování, doplnit do textu správný měsíc a pozastavit nebo ukončit fakturaci.
---

Fakturujete každý měsíc stejnou službu? Cinkbot podle šablony vystaví očíslovanou fakturu i ve dnech, kdy aplikaci neotevřete. [Odeslání e-mailem](/docs/faktury) je na vás.

## Nastavení opakování

1. Otevřete **Faktury → Pravidelné faktury → Nová pravidelná faktura**.
2. Pojmenujte šablonu, vyberte odběratele a doplňte položky.
3. Nastavte **Kdy začít** a zvolte periodu. Pro měsíční fakturaci můžete zapnout **Vystavovat poslední den v měsíci**. Datum **Kdy skončit** je nepovinné.
4. Zkontrolujte nejbližší termíny a částku. Přes **Náhled PDF** si můžete fakturu prohlédnout.

Pokud první termín připadá na dnešek, po kliknutí na **Vytvořit pravidelnou fakturu** se doklad vystaví **ihned**. Všechny doklady z tohoto plánu najdete v detailu šablony v části **Faktury ze šablony**.

## Jak do textu vložit měsíc

Do popisu položky napište třeba `Správa webu za {minule_obdobi}`. Na faktuře vystavené v březnu 2026 bude „Správa webu za únor 2026“. Pro měsíc vystavení použijte `{obdobi}`. Obě značky fungují i v úvodním textu a poznámce.

## Pozastavení nebo ukončení

V detailu šablony zvolte **Pozastavit**. Po kliknutí na **Obnovit** Cinkbot vynechá termíny, které mezitím uplynuly. Pokud šablonu smažete, vystavené faktury vám zůstanou.
