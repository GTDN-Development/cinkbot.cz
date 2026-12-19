# Cinkbot

Česká fakturace pro OSVČ a malé firmy od [GTDN](https://www.gtdn.online/).
Cílem je bezplatná služba na cinkbot.cz s otevřeným kódem a možností vlastního provozu.

Zatím je připravený statický web, vizuální identita a základ monorepa.
Fakturační aplikace je ve fázi návrhu.

[Produktová vize](docs/vision.md) · [Značka a podklady](docs/brand/README.md) · [Manuál v PDF](docs/brand/Cinkbot-identita-02.pdf)

![Logo, symbol a návrh mobilního rozhraní Cinkbotu](docs/brand/Cinkbot-identita-02.png)

## Lokální spuštění

Používáme Node.js 24, pnpm přes Corepack a Turborepo. Přesná verze Node.js je v souboru `.nvmrc`.
S nainstalovaným nvm spusťte z kořene repozitáře následující příkazy.

```sh
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Web běží na [localhost:4321](http://localhost:4321). Pro vývoj stačí lokální soubory.
Žádné klíče, databázi ani externí služby nepotřebujete.

## Struktura

| Cesta                      | Obsah                                                                    |
| -------------------------- | ------------------------------------------------------------------------ |
| [apps/web](apps/web)       | Statický web v Astro 7, TypeScript ve striktním režimu, Tailwind CSS 4   |
| [packages/ui](packages/ui) | Sdílená značka, písmo Instrument Sans a barvy pro web i budoucí aplikaci |
| [docs](docs)               | Vize, pravidla značky a návrhy obrazovek                                 |

## Příkazy

| Příkaz             | Co provede                                                 |
| ------------------ | ---------------------------------------------------------- |
| `pnpm dev:web`     | Spustí jen web                                             |
| `pnpm check`       | Ověří formátování, zkontroluje typy a sestaví web          |
| `pnpm format`      | Naformátuje zdrojové soubory přes Prettier                 |
| `pnpm build`       | Sestaví projekty v monorepu, web najdete v `apps/web/dist` |
| `pnpm preview:web` | Spustí lokální náhled sestaveného webu                     |
