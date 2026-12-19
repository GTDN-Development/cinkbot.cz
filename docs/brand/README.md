# Značka Cinkbot

[Manuál v PDF](Cinkbot-identita-02.pdf) · [Offline manuál v HTML](Cinkbot-identita-02.html) · [Náhled](Cinkbot-identita-02.png)

HTML stáhněte a otevřete v prohlížeči. Obsahuje i balíček pro designéra se soubory SVG a PNG, ikonami aplikace, písmem a barvami v CSS a JSON. Ukázky webu a mobilní aplikace v manuálu jsou návrhy s fiktivními údaji.

## Logo a symbol

Píšeme **Cinkbot** jako jedno slovo. Zvonek připomíná přijatou platbu, dvě oči v kopuli z něj dělají pomocníka. Nápis má vlastní kresbu a širší mezeru mezi „k“ a „b“.

- Od šířky 112 px používáme [celé logo](../../packages/ui/src/brand/logo.svg). Na švestkové ploše použijte [inverzní verzi](../../packages/ui/src/brand/logo-inverse.svg).
- Kolem loga nechte volnou alespoň polovinu šířky symbolu. Na malé plochy patří [samotný zvonek](../../packages/ui/src/brand/symbol.svg). Pro 16 a 24 px jsou v balíčku samostatné kresby.

## Barvy a písmo

| Barva   | Hodnota   | Použití                                                |
| ------- | --------- | ------------------------------------------------------ |
| Švestka | `#2A1832` | Inkoust pro čitelný text a částky, podklad hlavní akce |
| Limetka | `#D9F849` | Potvrzení úhrady spolu s fajfkou a textem „Zaplaceno“  |
| Bílá    | `#FFFFFF` | Podklad rozhraní a dokladů                             |

Švestka na limetce má kontrast 13,7 ku 1. Limetka na bílé jen 1,2 ku 1, proto ji na bílé nepoužíváme pro text. V rozhraní používáme Instrument Sans. Částky v tabulkách zarovnáváme doprava a používáme stejně široké číslice.

Pro implementaci používejte [zdrojové barvy](../../packages/ui/src/styles/tokens.css) a [sdílené styly](../../packages/ui/src/styles/tailwind.css). Písmo má [vlastní licenci OFL](../../packages/ui/src/fonts/OFL.txt).

## Jak mluvíme

Vykáme. Při úspěchu stačí „Cink! Máte zaplaceno.“ Při chybě řekneme, co se stalo a co člověk může udělat dál. Například „Faktura je uložená. E-mail se nepodařilo odeslat. Zkuste to znovu.“
