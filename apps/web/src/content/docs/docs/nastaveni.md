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

V **Nastavení → Fakturační profil** upravíte adresu, režim DPH nebo e-mail pro odpovědi. Vystavené doklady si ponechají původní údaje.

Před uložením nového režimu DPH uvidíte, kolik konceptů má jiný režim a kolik aktivních [pravidelných faktur](/docs/pravidelne-faktury) vyžaduje úpravu sazeb. Stejnou kontrolu můžete zadat agentovi přes `preview_vat_change`. Stačí mu [čtení fakturačního profilu a faktur](/docs/opravneni). Náhled nic nezmění.

Chcete na starších dokladech opravit třeba adresu dodavatele? Po uložení profilu zvolte **Hromadná oprava faktur**. V poli **Vystaveno od (včetně)** přepište dnešní datum a v náhledu zkontrolujte změny. Najednou můžete potvrdit až 50 oprav. Režim DPH se tím nezmění.

V části **Banka a platby** přidáte účty a vyberete výchozí. Ke každému číslu můžete doplnit **Název účtu**, třeba „Provoz“ nebo „E-shop“. Název vidí váš tým a aplikace s oprávněním číst nastavení banky. Na faktuře ani v QR platbě se neobjeví.

Při vystavování faktury nebo úpravě pravidelné šablony vyberete jiný účet přes **Další možnosti → Bankovní účet**. Přejmenování účtu nezmění platební údaje na vystavených fakturách.

## Splatnost a e-mailové šablony

V části **Fakturace a číslování** nastavíte obvyklou splatnost a způsob úhrady. V e-mailové šabloně klikněte na **Vložit údaj** u předmětu nebo textu. Na místo kurzoru tak vložíte `{číslo}`, `{splatnost}` nebo `{částka}`. U faktury Cinkbot doplní celou částku, u [upomínky](/docs/uhrady-a-upominky) jen zbývající dluh. Šablona pro faktury se použije i při [automatickém odesílání PDF](/docs/pravidelne-faktury).

## Jak nastavení změnit přes agenta

> U nových faktur chci splatnost 30 dní a šablonu Úsporná. Pro účetní chci standardně exportovat ISDOC. Ukaž mi, co se změní, a zatím nic neukládej.

Jako vlastník profilu povolte [připojenému agentovi](/docs/opravneni) **Číst nastavení faktur a účetnictví**. Přes `read_invoice_settings` zjistí současné hodnoty a přes `preview_invoice_settings` vám ukáže navržené změny. U číselné řady uvidíte i příští číslo faktury a variabilní symbol. Náhled číslo nezarezervuje.

K uložení přes `update_invoice_settings` potřebuje agent navíc oprávnění **Měnit vzhled, číslování a účetní nastavení**. Pokud mezitím nastavení změnil někdo jiný, požádejte agenta o nový náhled.

- U [vzhledu faktur](/docs/vzhled-faktur) můžete změnit šablonu, barvu a QR platbu. Logo a obrázek razítka s podpisem můžete každý zvlášť přidat, vyměnit nebo odebrat. Uložené koncepty a vystavené doklady si ponechají původní vzhled.
- V **Daně a účetnictví** můžete zvolit způsob evidence, pásmo paušální daně a výchozí formát [exportu pro účetní](/docs/ucetni). Volba pásma slouží k zobrazení orientační zálohy. Režim DPH, údaje dodavatele a bankovní účty se tím nezmění.
