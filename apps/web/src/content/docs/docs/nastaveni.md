---
title: Nastavení fakturace
description: Jak navázat na poslední číslo faktury, nastavit splatnost, změnit bankovní účet a upravit texty e-mailů.
---

Fakturujete za víc firem? V nabídce pod názvem profilu zvolte **Přidat profil**. Každý profil má vlastní číslování, účty a [tým](/docs/tym-a-pristupy). Nastavení mění vlastník vybraného profilu.

## Přechod z jiné aplikace a číselná řada

Pokud přecházíte během roku, připravte si číslo poslední vystavené faktury.

1. Otevřete **Nastavení → Fakturace a číslování**.
2. Vyberte **Navázat na poslední fakturu**. Zadejte celé číslo včetně letošního roku a klikněte na **Převzít řadu**.
3. V náhledu ověřte číslo příští faktury i variabilní symbol. Pokud Cinkbot formát nerozpozná, nastavte řadu ručně.
4. Potvrďte tlačítkem **Uložit změny**.

Tím určíte číslo další faktury. Starší doklady se do Cinkbotu samy nepřenesou.

## Přenos starších faktur

Při [připojení agenta](/docs/pripojeni) vyberte předvolbu **Import dat**. Začněte jedním dokladem. Požádejte agenta, aby zatím připravil jen náhled pomocí `preview_invoice_import`. Ověřte číslo, účet, variabilní symbol a celkovou částku. Teprve pak dejte agentovi pokyn k importu. Úhrady se přenášejí samostatně.

## Údaje dodavatele a účty

V **Nastavení → Fakturační profil** upravíte adresu, režim DPH nebo e-mail pro odpovědi. Vystavené doklady si ponechají původní údaje. Pokud potřebujete opravit i některé z nich, zvolte **Hromadná oprava faktur** a před potvrzením zkontrolujte výběr.

V části **Banka a platby** přidáte účty a vyberete výchozí. Pro jednu fakturu můžete při vystavování vybrat jiný účet přes **Další možnosti → Bankovní účet**.

## Splatnost a e-mailové šablony

V části **Fakturace a číslování** nastavíte obvyklou splatnost a způsob úhrady. V šablonách e-mailů můžete používat `{číslo}`, `{splatnost}` a `{částka}`. U faktury Cinkbot doplní celou částku, u [upomínky](/docs/uhrady-a-upominky) jen zbývající dluh.
