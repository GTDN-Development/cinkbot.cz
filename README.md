# Cinkbot

[GTDN](https://www.gtdn.online/) is building Cinkbot for Czech freelancers and small businesses. The goal is to issue an invoice on a phone, send it as a PDF and see when the customer pays.

**Project status** — This repository contains the [Astro website](apps/web) and [shared design assets](packages/ui). The invoicing app is in planning. We plan to offer free invoicing at [cinkbot.cz](https://cinkbot.cz).

[Product vision](docs/vision.md) · [Planned features](docs/features.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [Brand guide](docs/brand/README.md)

![Cinkbot wordmark, bell symbol and mobile interface concept](docs/brand/Cinkbot-identita-02.png)

## Run the website

Use Node.js 24, Corepack and pnpm. The repository pins Node.js in [`.nvmrc`](.nvmrc) and pnpm in [`package.json`](package.json). With nvm installed, run these commands from the repository root.

```sh
nvm install
corepack enable
pnpm install --frozen-lockfile
pnpm dev:web
```

Open [localhost:4321](http://localhost:4321). The static site needs no credentials, database or external services.

| Command            | Purpose                                                      |
| ------------------ | ------------------------------------------------------------ |
| `pnpm dev`         | Start all workspace development servers                      |
| `pnpm check`       | Check formatting and types, then build the workspace         |
| `pnpm format`      | Format source files with Prettier                            |
| `pnpm build`       | Build all projects, including the website in `apps/web/dist` |
| `pnpm preview:web` | Preview the built website locally                            |

Use English for code and project documentation. The website, app and invoice copy are in Czech.

## Assets

The [brand guide](docs/brand/README.md#rights) covers rights to the Cinkbot and GTDN artwork. Instrument Sans ships under the [SIL Open Font License 1.1](packages/ui/src/fonts/OFL.txt).
