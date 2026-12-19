# Cinkbot brand

[PDF guide](Cinkbot-identita-02.pdf) · [Offline HTML guide](Cinkbot-identita-02.html) · [Preview](Cinkbot-identita-02.png)

The original Czech design exports show early website and mobile concepts with fictional data. The example copy describes design ideas only. For project status, see the [README](../../README.md). The mockups do not define pricing or service terms.

Download the HTML file and open it locally to access the design kit. It includes SVG and PNG artwork, app icons, fonts and color values in CSS and JSON.

## Logo and symbol

Write **Cinkbot** as one word. The bell represents an incoming payment. The two eyes in the dome give it the look of a small assistant. The custom wordmark has extra space between the “k” and “b”.

- Use the [full logo](../../packages/ui/src/brand/logo.svg) at widths of 112 px or more. Use the [inverse version](../../packages/ui/src/brand/logo-inverse.svg) on plum.
- Leave at least half the symbol's width around the logo. Use the [bell](../../packages/ui/src/brand/symbol.svg) alone in tight spaces. The kit includes dedicated 16 px and 24 px versions.

## Color and type

| Color | Value     | Use                                                          |
| ----- | --------- | ------------------------------------------------------------ |
| Plum  | `#2A1832` | Text, amounts and primary actions                            |
| Lime  | `#D9F849` | Confirmed payments, paired with a check mark and “Zaplaceno” |
| White | `#FFFFFF` | App and document backgrounds                                 |

Plum on lime has a contrast ratio of 13.7 to 1. Lime on white has a ratio of only 1.2 to 1, so avoid lime text on white. Use Instrument Sans and right-align amounts with tabular figures.

Use the shared [color tokens](../../packages/ui/src/styles/tokens.css) and [Tailwind theme](../../packages/ui/src/styles/tailwind.css).

## Czech product copy

Address customers formally. Keep success messages short, such as “Cink! Máte zaplaceno.” When an action fails, say what happened and what the customer can do next. For example, “Faktura je uložená. E-mail se nepodařilo odeslat. Zkuste to znovu.”

## Rights

The respective owners reserve all rights to the following brand assets.

- Cinkbot artwork in [`packages/ui/src/brand`](../../packages/ui/src/brand)
- The GTDN wordmark, favicons and app icon in [`apps/web/public`](../../apps/web/public)
- The original HTML, PDF and PNG visual identity guides in this directory and the artwork in the embedded design kit

Use your own branding for an independent deployment unless you have permission to reuse these assets. Instrument Sans, including the copies in the design kit, retains its [SIL Open Font License](../../packages/ui/src/fonts/OFL.txt).
