# Cinkbot brand

Run `pnpm dev:web` and open [Značka](http://localhost:4321/znacka) to preview the current identity and download individual files or the full ZIP. Astro generates the [brand kit](../../apps/web/scripts/branding.mjs) in `apps/web/public/znacka` at startup and build time from [shared artwork](../../packages/ui/src/brand), colors and type.

After editing `favicon.svg` or `app-icon.svg`, run `node apps/web/scripts/brand-icons.mjs` from the repository root. Commit the regenerated ICO, Apple touch icon and [PWA icons](../../apps/app/static/icons) with their sources so the app can build independently. The maskable icon leaves extra space for device-specific crops. The [v1 invoice mark](../../packages/documents/src/v1/mark.svg) stays fixed for reproducible documents.

## Original concepts

[PDF guide](Cinkbot-identita-02.pdf) · [Offline HTML guide](Cinkbot-identita-02.html) · [Preview](Cinkbot-identita-02.png)

The original Czech design exports show early website and mobile concepts with fictional data. The example copy describes design ideas only. For project status, see the [README](../../README.md). The mockups do not define pricing or service terms.

The HTML file includes the original artwork and downloadable assets from the concept phase.

## Logo and symbol

Write **Cinkbot** as one word. The bell represents an incoming payment. The two eyes in the dome give it the look of a small assistant. The custom wordmark has extra space between the “k” and “b”.

- Use the [full logo](../../packages/ui/src/brand/logo.svg) at widths of 112 px or more. Use the [inverse version](../../packages/ui/src/brand/logo-inverse.svg) on plum.
- Leave at least half the symbol's width around the logo. Use the [bell](../../packages/ui/src/brand/symbol.svg) alone in tight spaces. Use the standalone mark from 24 px and the [simplified favicon](../../packages/ui/src/brand/favicon.svg) at 16 px.

## Color and type

| Color | Value     | Use                                                          |
| ----- | --------- | ------------------------------------------------------------ |
| Plum  | `#2A1832` | Text, amounts and primary actions                            |
| Lime  | `#D9F849` | Confirmed payments, paired with a check mark and “Zaplaceno” |
| White | `#FFFFFF` | App and document backgrounds                                 |

Plum on lime has a contrast ratio of 13.7 to 1. Lime on white has a ratio of only 1.2 to 1, so avoid lime text on white. Use Instrument Sans and right-align amounts with tabular figures.

Use the shared [color tokens](../../packages/ui/src/styles/tokens.css) and [Tailwind theme](../../packages/ui/src/styles/tailwind.css).

### App palette

The [Czech design notes](ovocna-paleta.md) and [interactive preview](ovocna-paleta.html) show the prototype for the shared picker. The [palette](../../packages/core/src/profile-colors.ts) defines the shared swatches and print colors. The [Tailwind plugin](../../apps/app/src/lib/profile-theme.ts) generates light and dark scales. [App CSS](../../apps/app/src/app.css) maps them to shadcn tokens. The app keeps the original logo mask, solid charts and button variants. Open the preview locally to compare both modes and try a profile photo. Run `node docs/brand/overit-paletu.mjs` with Playwright Chromium installed to check the prototype’s color pairs.

## Czech product copy

Address customers formally. Keep success messages short, such as “Cink! Máte zaplaceno.” When an action fails, say what happened and what the customer can do next. For example, “Faktura je uložená. E-mail se nepodařilo odeslat. Zkuste to znovu.”

## Rights

[Brand and artwork permissions](../../BRAND.md) cover self-hosting, redistribution, editorial use and independent services. The [MIT License](../../LICENSE) applies to the code. When giving your service a new identity, review these assets.

- Cinkbot artwork in [`packages/ui/src/brand`](../../packages/ui/src/brand)
- [Installed app icons](../../apps/app/static/icons) and the [invoice mark](../../packages/documents/src/v1/mark.svg)
- The [GTDN wordmark](../../apps/web/public/gtdn.svg) and [3D bell illustration](../../apps/web/src/assets/cinkbot.webp)
- The original HTML, PDF and PNG visual identity guides in this directory and the artwork in the embedded design kit

You can keep the built-in invoice mark. Preserve the original templates for previously issued documents. Instrument Sans, including the copies in the design kit, retains its [SIL Open Font License](../../packages/ui/src/fonts/OFL.txt).
