---
title: Jak připojit AI agenta
description: Jak připojit ChatGPT, Claude, Grok Bot, Cursor nebo Codex k Cinkbotu přes MCP a ověřit první dotaz.
---

Nejdřív si v Cinkbotu vytvořte [fakturační profil](/docs/prvni-faktura). V aplikaci, kterou chcete připojit, přidejte vzdálený server MCP. Pokud se vás zeptá na typ připojení, vyberte **Streamable HTTP** a přihlášení přes **OAuth**. Dostupnost závisí na tarifu a nastavení vašeho týmu.

U [vlastní instalace](/docs/vlastni-instalace) použijte adresu MCP serveru z **Nastavení → Moje propojení**.

## ChatGPT

Na webu otevřete **Plugins → + → Add custom MCP server**. V pracovním prostoru Business přidává server správce nebo vlastník. U Enterprise a Edu může správce pověřit i další členy.

Zadejte název **Cinkbot**, vyberte **OAuth** a vložte adresu serveru.

```text
https://app.cinkbot.cz/mcp
```

Přečtěte si upozornění a zvolte **Create as a plugin**. Po [připojení](#dokončení-připojení) vyberte Cinkbot v novém chatu přes `@`. [Návod pro ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Claude

Otevřete **Connectors → + Add → Add custom connector** a vložte adresu serveru. V tarifu Free máte místo pro jeden vlastní konektor.

```text
https://app.cinkbot.cz/mcp
```

Zvolte **Continue**, vyberte **OAuth → Automatic registration (DCR)** a potvrďte tlačítkem **Add**. Po [připojení](#dokončení-připojení) zapněte konektor přes **+ → Connectors**. [Návod pro Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## Grok Bot

Na počítači otevřete **Connect apps → Add a custom connector**. Zadejte název **Cinkbot**, typ **Remote HTTPS** a adresu serveru.

```text
https://app.cinkbot.cz/mcp
```

Zvolte **Add plugin** a pak **Authenticate**. [Připojení](#dokončení-připojení) sdílejí všichni boti ve vašem účtu. [Návod pro Grok Bot](https://docs.grok.com/grok-bot/computer-and-apps)

## Cursor

V projektu vytvořte soubor `.cursor/mcp.json`. Pokud už existuje, doplňte do `mcpServers` jen položku `cinkbot`. Pro všechny projekty použijte `~/.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "cinkbot": {
      "url": "https://app.cinkbot.cz/mcp"
    }
  }
}
```

Po uložení [dokončete připojení](#dokončení-připojení). [Nastavení MCP pro Cursor](https://docs.grok.com/build/agents-window/mcp)

## Codex

V terminálu přidejte Cinkbot mezi servery [Codex CLI](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

```sh
codex mcp add cinkbot --url https://app.cinkbot.cz/mcp
```

Pokud se přihlášení nespustí, zadejte `codex mcp login cinkbot`.

## Dokončení připojení

Při přihlášení v Cinkbotu zkontrolujte fakturační profil a [oprávnění](/docs/opravneni). Pro první dotaz stačí zapnout jen **Čtení → Číst přehled fakturace**. Zvolte **Povolit přístup** a v chatu se zeptejte [„Kolik mi ještě dluží?“](/docs/agenti#kolik-mi-ještě-dluží).

## Vlastní integrace přes REST API

Pro propojení s vlastním softwarem použijte [specifikaci OpenAPI 3.1](https://app.cinkbot.cz/api/v1/openapi.json). Požadovaná oprávnění najdete u každé operace v `x-required-scopes`. Fakturační profil určuje přístupový token, při volání ho nezadáváte.

### Přehledy a pohyby za období

| Údaj                           | Nástroj MCP                  | Cesta pro `GET` pod `/api/v1` |
| ------------------------------ | ---------------------------- | ----------------------------- |
| Přehled fakturace              | `read_dashboard`             | `/dashboard`                  |
| Kontakty podle obratu a dluhu  | `read_customer_rankings`     | `/invoices/customer-rankings` |
| Součet podle filtrů faktur     | `read_invoice_activity`      | `/invoices/activity`          |
| Jednotlivé doklady nebo platby | `read_invoice_activity_rows` | `/invoices/activity/rows`     |

U všech čtyř dotazů je výchozí období od 1. ledna do dneška (`period=year`). Pro minulý měsíc použijte `period=previousMonth`, pro celou historii `period=all`. Vlastní období zadáte místo `period` dvojicí `from` a `to` ve tvaru `YYYY-MM-DD`. Oba dny se započítají. Konec období může být nejpozději dnes podle pražského času.

`read_dashboard` vrátí za zvolené období časovou řadu `rows`, součty `totals` a odběratele s nejvyšším obratem `topCustomers`. Pole `months` a `years` vždy pokrývají kalendářní měsíce letošního roku a posledních pět kalendářních let včetně letoška. Aktuální dluhy zahrnují všechny roky i v žebříčku kontaktů.

Pokud jste přes `read_customer_rankings` dosud získávali obrat za celou historii, zadejte nově `period=all`. Výchozí žebříček zahrnuje jen aktivní kontakty, s `archived=true` jen archivované. Žebříček v kontaktech ukazuje kladné obraty a aktuální jména z adresáře. Přehled v `topCustomers` zahrnuje obě skupiny, používá jména z dokladů a počítá i s nulovým či záporným obratem po dobropisech.

V `totals` najdete počet dokladů `count`, vyfakturovanou částku `grossHalere` a přijaté úhrady po odečtení vratek `paidHalere`. Částky jsou řetězce v celých haléřích. Počty úhrad a vratek uvádí `totals` odděleně v `paymentCount` a `refundCount`. V jednotlivých řádcích grafu `rows` zahrnuje `paymentCount` i vratky.

Pro kontrolu [jednotlivých pohybů](/docs/agenti#které-platby-tvoří-součet) zadejte stejné období a filtry u součtu i rozpisu. Například takto získáte únorové úhrady a vratky k fakturám vystaveným kdykoli.

```http
GET /api/v1/invoices/activity?from=2026-02-01&to=2026-02-28
GET /api/v1/invoices/activity/rows?from=2026-02-01&to=2026-02-28&kind=received
```

Pro vystavené doklady včetně dobropisů a storen použijte `kind=invoiced`. Každý řádek obsahuje ID dokladu `id`, úhrady a vratky mají navíc vlastní `paymentId`. Dokud je `hasMore` pravda, zvyšte `offset` o počet vrácených položek.

### Upozornění a kontrola režimu DPH

S oprávněním `notifications:read` vrátí `GET /api/v1/notifications/count` počet nepřečtených upozornění k fakturám (`count_notifications`). Jejich seznam získáte přes `GET /api/v1/notifications?unreadOnly=true` (`list_notifications`). Bez filtru se zobrazí i přečtená upozornění. Pokud odpověď obsahuje `more: true`, pokračujte zvýšením `offset` o počet vrácených položek.

Před přechodem na plátcovství DPH můžete [ověřit dopad změny](/docs/nastaveni#údaje-dodavatele-a-účty) přes `GET /api/v1/billing-profile/vat-change/preview?vatStatus=payer` (`preview_vat_change`). Potřebujete `supplier:read` a `invoice:read`.

### Pořadí faktur a kontakt

Seznamy `list_invoices` a `list_invoice_summaries` standardně začínají nejnovějším datem vystavení. U vyhledávání má přednost přesná shoda čísla a pak poslední úprava. U řady pravidelných faktur (`recurringId`) rozhoduje plánované datum. Koncepty se řadí podle uložení. Původní řazení podle poslední úpravy získáte pomocí `sort=saved&direction=desc`. Pro pět posledních vystavených dokladů stačí `status=issued&limit=5`.

Pro rozpis pohybů konkrétního kontaktu přidejte k období `customerId` v nástrojích `read_invoice_activity` a `read_invoice_activity_rows`. Oba nástroje potřebují `invoice:read` i `invoice:payments:read`. Roční graf kontaktu má samostatnou volbu roku.

### Nastavení a přístupy

Vlastní předvolby přečtete přes `GET /preferences` a upravíte přes `PATCH /preferences` s aktuální hodnotou `version`. Pole `digestKinds` obsahuje celý výběr pro ranní e-mail. Prázdný seznam souhrn vypne. Pole `defaults` nahrazuje výchozí nastavení zobrazení.

Pro změnu banky, týmu nebo propojení zavolejte `POST /bank-changes`, `POST /team-changes` nebo `POST /security-changes`. Vraťte uživateli odkaz `approvalUrl` pro [potvrzení v aplikaci](/docs/opravneni#nastavení-a-potvrzování-změn). Všechny cesty začínají `/api/v1`.

Stav ověřte ze stejného propojení přes `GET` na cestě doplněné o `/{id}`. Dokud uživatel žádost nepotvrdí (`approved`) nebo nezamítne (`rejected`), zůstane otevřená (`pending`). Po 15 minutách nevyřízená žádost vyprší (`expired`). Odpojením aplikace se její žádosti smažou.
