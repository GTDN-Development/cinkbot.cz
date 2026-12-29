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
