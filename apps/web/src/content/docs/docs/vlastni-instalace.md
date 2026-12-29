---
title: Vlastní instalace
description: Jak spustit Cinkbot pomocí Docker Compose, vytvořit první účet a připravit vlastní server.
---

Vlastní instalace má samostatnou databázi, účty i nastavení. Účet z cinkbot.cz se do ní nepřenese.

## První spuštění

Připravte si Docker s Compose a Buildx, shell kompatibilní s POSIX a OpenSSL. V kořenové složce staženého projektu spusťte postupně tyto příkazy.

```sh
./deploy/cinkbot init
./deploy/cinkbot build
./deploy/cinkbot up
./deploy/cinkbot ps
./deploy/cinkbot mail-check
```

1. Na stejném počítači otevřete [Cinkbot](http://127.0.0.1:5180) a zaregistrujte se.
2. V místní schránce [Mailpit](http://127.0.0.1:5181) najděte ověřovací e-mail.
3. Vraťte se do původního prohlížeče, vložte šestimístný kód a [nastavte fakturační profil](/docs/prvni-faktura).

**Mailpit zachytává i faktury a upomínky.** Zákazníkům zatím nic nepřijde. Schránku ponechte přístupnou jen místně.

## Vlastní server a ostrý provoz

Ve výchozím nastavení si účet může založit každý, kdo aplikaci otevře. Než ji zpřístupníte, omezte přístup na své uživatele.

Podle návodu v `docs/self-hosting.md` nastavte vlastní adresu s HTTPS, odesílání přes SMTP a zálohování databáze i obrázků. Vyzkoušejte obnovu ze zálohy. Soubor `.env.standalone` obsahuje přístupové údaje, uložte ho odděleně a bezpečně.

Pro [připojení agentů](/docs/pripojeni) na vlastní doméně povolte `CINKBOT_MCP_REGISTRATION=1`, spusťte znovu `./deploy/cinkbot up` a použijte adresu své instalace s cestou `/mcp`.
