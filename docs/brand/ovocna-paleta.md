# Ovocná paleta pro Cinkbot

[Otevřít interaktivní návrh](ovocna-paleta.html) · [Ověřit kontrast](overit-paletu.mjs)

## V aplikaci

[Společná paleta](../../packages/core/src/profile-colors.ts) určuje názvy, pořadí, vzorky, druhou řadu grafu a tiskové odstíny. [Tailwind](../../apps/app/src/lib/profile-theme.ts) z ní při sestavení odvodí světlou a tmavou sadu pro každý profil. [CSS aplikace](../../apps/app/src/app.css) napojí odstíny na [tokeny shadcn-svelte](https://www.shadcn-svelte.com/docs/theming). Přepnutí profilu mění hodnoty proměnných i v otevřených nabídkách. Karty, stránky a dialogy si ponechávají základní povrchy.

| Použití             | Tokeny a chování                                                                                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tlačítka a iniciály | `primary` a `primary-foreground` počítají i s 80% krytím při najetí.                                                                                                                                                 |
| Aktivní navigace    | `accent` a `accent-foreground` vyznačují aktivní položku.                                                                                                                                                            |
| Odkazy a výběr      | `text-primary` má čitelnější odstín pro text. `border-primary` a `ring-primary` mají výraznější odstín pro tenké linky. Stejnou barvu používá 2px rámeček fotky.                                                     |
| Grafy               | `chart-1` a `chart-2` zajišťují kontrast výplní vůči kartě. Příbuzné motivy sdílejí druhou řadu. Sloupce zůstávají bez obrysu.                                                                                       |
| Logo                | `brand-symbol` vybarvuje původní masku s průhlednými výřezy očí. U světlé Limetky má zvonek trochu tmavší odstín, u tmavé Švestky zůstává limetkový.                                                                 |
| Vzorky a štítky     | V tabulce a filtru určuje místní `primary` barvu tečky. `secondary` a `secondary-foreground` obarví podklad a text. Jablko a Limetka mají pro malé značky samostatné odstíny. Vzorky a uložený HEX zůstávají stejné. |

Ve světlém režimu používá Švestka pro tlačítka, symbol loga a vzorky odstín `#351F3F`. První řada grafů (`chart-1`) má původní světlejší fialovou `#704080`. Základní text, uložený HEX štítku a tiskový odstín zůstávají `#2A1832`. Podklad aktivní položky a zvýraznění v rozbalovací nabídce (`accent`) obsahují 12 % Švestky. U ostatních světlých motivů je podíl 16 %, ve tmě vždy 18 %.

Vedlejší text, pole a dělicí linky přebírají v prostoru OKLCH odstín motivu a malou část jeho sytosti. Jejich světlost zůstává v každém režimu stejná. Při vynucených systémových barvách si vzorky zachovávají výplň, fokus používá systémovou barvu.

Pro zapnutý přepínač a vybraný den v kalendáři se barva ukazatele a textu váže na `primary-foreground`. Oba prvky tak zůstávají čitelné i na světlých výplních. Ve sdílených komponentách zůstávají stejné varianty a rozměry.

V šablonách PDF zvýrazňuje nová barva jen jednu linku a částku k úhradě. Původní odstíny zůstávají na dříve vystavených fakturách.

[Prohlížečové testy](../../apps/app/tests/profile-colors.spec.ts) měří výsledné barvy sestavené aplikace. [Kontrola vzorků](../../apps/app/tests/palette.ts) porovnává výplně všech 13 koleček s paletou u profilu, v editoru štítku i v nastavení faktury. Celou sadu spustí `pnpm test:browser`.

## Původní návrh a interaktivní prototyp

Následující poznámky a měření patří k prvnímu interaktivnímu návrhu. Prototyp zachycuje i dřívější variantu s obrysy. V aplikaci platí pravidla v předchozí části.

**Doporučuji jednu nabídku třinácti barev a tři nezávislé volby.** Název, pořadí a vzhled kolečka se v daném režimu shodují v nastavení profilu, v editoru štítku i na faktuře. Při změně profilu si štítky i faktury ponechají svou barvu. Výchozí volbou zůstane **Švestka**.

Prototyp se otevírá na volbě **Limetka**, aby byl dobře vidět rozdíl v logu a grafu. Přepínač „Dnes“ ukazuje odstíny z aplikace, „Předchozí“ první návrh a „Nová paleta“ upravené barvy. Rozložení je při porovnání stejné. „Vše“ propojí tři volby jen pro ukázku. Samostatně můžete zkusit třeba profil **Máta**, štítek Design **Malina** a fakturu **Švestka**. V místním prototypu lze vybrat i vlastní fotku. Zůstane jen v otevřeném okně.

## Odstíny vycházejí ze vzhledu plodů

Jako vodítko slouží slupka zralého plodu za denního světla. U [fíku](https://www.pcfma.org/produce/figs) se do fialové přidává tón růžové dužiny. U [borůvky](https://www.bristol.ac.uk/news/2024/february-/blueberries.html) je typický modrý voskový povlak. Pro jablko jsem vybral jasně zelenou odrůdu [Granny Smith](https://extension.umd.edu/resource/important-apple-cultivars-mid-atlantic-region-eb-2023-0684). Konkrétní barvy jsou návrhářskou interpretací pro rozhraní.

| Název       | Podle čeho ho poznat                                 | Světlý vzorek | Tmavý vzorek | Text faktury | Neutrální řada |
| ----------- | ---------------------------------------------------- | ------------- | ------------ | ------------ | -------------- |
| Švestka     | Tmavá fialová značky, ve tmě světlejší odlesk slupky | `#2A1832`     | `#B373D0`    | `#2A1832`    | mauve          |
| Fík         | Teplá vínově fialová                                 | `#932D67`     | `#D5859E`    | `#792249`    | mauve          |
| Ostružina   | Tmavá fialová se studeným modrým odleskem            | `#422F80`     | `#7E6EFD`    | `#41216D`    | slate          |
| Borůvka     | Ojíněná modř                                         | `#2756A3`     | `#5698F1`    | `#26437E`    | slate          |
| Máta        | Chladná zelená s tyrkysovým nádechem                 | `#00BD9A`     | `#2ADDAE`    | `#005D4B`    | mist           |
| Jablko      | Sytá zelená slupka                                   | `#6BB734`     | `#7CC946`    | `#375D00`    | olive          |
| Limetka     | Žlutozelená podobná akcentu značky                   | `#BCF92F`     | `#BBFB3C`    | `#3C6300`    | olive          |
| Banán       | Teplá žlutá zralé slupky                             | `#FAC700`     | `#F7CC0E`    | `#804900`    | olive          |
| Mandarinka  | Oranžová s nádechem zlaté                            | `#FF8008`     | `#FF9D00`    | `#9E3500`    | taupe          |
| Jahoda      | Jasná, teple červená                                 | `#F83623`     | `#F9694E`    | `#9F0712`    | taupe          |
| Malina      | Studená červená do karmínova                         | `#CE0A4E`     | `#FF3278`    | `#A50042`    | mauve          |
| Dračí ovoce | Výrazná růžová slupka                                | `#FA32B6`     | `#FF76CF`    | `#92045D`    | mauve          |
| Mono        | Ve světlém režimu černá, ve tmavém bílá              | `#000000`     | `#FFFFFF`    | `#000000`    | neutral        |

### Proč tmavý režim působí živěji

Dnešní [styly profilů](../../apps/app/src/app.css) používají ve tmě pro hlavní akci i vzorek velmi světlé odstíny. U jedenácti srovnatelných barev, tedy bez nových voleb Limetka a Mono, klesá v návrhu průměrná světlost L z 0,814 na 0,725 a stoupá průměrná barevnost C z 0,116 na 0,173 v [OKLCH](https://www.w3.org/TR/css-color-4/#specifying-oklab-oklch). Největší rozdíl je u výchozí barvy, kde téměř bílou `#EBDCF1` nahrazuje `#B373D0`. Kontrast se měří zvlášť.

Vycházím z [palety Tailwind CSS](https://tailwindcss.com/docs/colors) v přiloženém souboru. U volby Limetka je základem `lime-300` s vyšší sytostí a pro text `lime-800`. [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale) odděluje odstíny pro plochu, ohraničení, akci a text. Díky tomu může mít třeba Banán jasně žluté tlačítko s tmavým nápisem.

Proti prvnímu návrhu je noční Švestka tmavší a méně růžová. Fík se posunul k barvě dužiny a Ostružina ke studené fialové. Borůvka má hlubší modř, Jablko o něco žlutější zelenou. Stejný vzorek teď vyplňuje zvonek v logu, hlavní tlačítko, první řadu grafu a její značku v legendě. Výjimkou je výchozí Švestka ve tmě, kde zůstává limetkový zvonek značky.

Pro [sladění neutrálních ploch](https://www.radix-ui.com/colors/docs/palette-composition/composing-a-palette) stačí jemně tónovat karty, nabídky a pozadí při najetí. Ukázka míchá ve světlém režimu 53 % odstínu 100 s bílou a ve tmě 52 % odstínu 800 s `neutral-900` v sRGB. Základ stránky, význam stavů, veřejný web a papír zůstávají stabilní. Přepínačem pod ukázkou lze tónování vypnout.

### Kde se změna projeví

- **Profil s fotkou.** [Avatar](../../apps/app/src/lib/components/ProfileAvatar.svelte) už má obrys, který je pro výchozí profil průhledný. Zachovat mezeru 1 px od fotky a zapnout barevný obrys 2 px i pro volbu Švestka. Na velkém náhledu v nastavení doporučuji 3 px. Ve [výběru profilů](../../apps/app/src/lib/components/ProfileSwitcher.svelte) má každý profil svou barvu a aktuální navíc fajfku. Rámeček klávesnicového fokusu patří celému tlačítku. Osobní avatar zůstane bez barevného obrysu.
- **Výběr barvy.** Jeden sdílený vzorek o průměru 28–32 px, všude se jménem a fajfkou v kontrastnější z černé a bílé. Světlé výplně dostanou tmavší okraj. Vybraná volba má plný vnější obrys, fokus odlišný přerušovaný. Na dotyk cílit na 44 × 44 px a podle místa zalomit řádky. Zachovat nativní přepínače nebo [ekvivalentní ovládání šipkami](https://www.w3.org/WAI/ARIA/apg/patterns/radio/). Stejné názvy použít i v nabídce bez JavaScriptu.
- **Štítky.** V [seznamu](../../apps/app/src/lib/invoices/InvoiceTags.svelte), editoru, filtrech i nabídkách použít stejnou tečku. Švestka dnes přebírá `#2B1936` i ve tmě. Na 12% podkladu přes `#171717` vychází kontrast výplně jen 1,10 : 1. V návrhu je to 3,93 : 1. Pozadí štítku je směs 11 % jeho vzorku s povrchem, ve tmě 17 %. Text používá vlastní kontrastní odstín. Vedle barvy zůstává název.
- **Akce a stavy.** [Tlačítka](../../packages/ui/src/button/variants.ts) při najetí dnes používají 80% krytí. U Jantarové na bílé tím text klesá na 4,37 : 1. Navrhuji plný, předem ověřený odstín. Ve stavu „Uhrazeno“ je [značková limetka](README.md) `#D9F849` jen pod fajfkou v barvě `#2A1832` s kontrastem 13,70 : 1. Jemnější podklad celého štítku nechává vyniknout hlavní tlačítko. „Po splatnosti“ má stále varovnou ikonu a samostatnou červenou. Ve světlé ukázce se kontrast textu zvyšuje z přibližně 4,13 na 6,33 : 1.
- **Grafy.** Dvě série mají stálé pořadí, popisky a různé zakončení sloupců. Zachovat dostupnou [tabulku hodnot](../../apps/app/src/lib/dashboard/ChartTable.svelte). U voleb Máta, Jablko, Limetka, Banán a Mandarinka má samotná výplň na světlé kartě kontrast pod 3 : 1. Limetka například dosahuje jen 1,19 : 1. Proto má sloupec po celém obvodu [kontrastní hranu](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) silnou 1 px ve stejném tónu. Stejný princip používám na značce v legendě i na zvonku.
- **Faktura.** Miniatura, velký náhled a PDF potřebují společnou dvojici barev pro linku a text. Dnes [miniatura](../../apps/app/src/lib/invoices/TemplatePreview.svelte) používá přímo akcent, zatímco [současné šablony](../../packages/documents/src/v2/light.css) tmaví písmo přimícháním černé. U nové volby Limetka má linka `#578900` a text `#3C6300`. Poslední volba má v obou režimech název **Mono** a identifikátor `mono`. Na bílém papíře je výstup v obou režimech černý.

### Nasazení bez změny vydaných dokladů

1. **Oddělit tiskové hodnoty.** [Dnešní paleta](../../packages/core/src/profile-colors.ts) se přes [nastavení dodavatele](../../packages/core/src/supplier.ts) propisuje do barev faktur. [Generátor](../../packages/documents/src/index.ts) skládá doklad z uložené šablony a klíče barvy. Zachovat všech 18 starých hodnot a výjimky pro sedm verzí šablon. Nové dvojice odstínů dostanou nové stabilní klíče. Starý výběr včetně původního názvu zobrazit při editaci a v historii. Změnu provést až po výslovném výběru nové barvy.
2. **Zavést společnou nabídku.** Použít jeden katalog názvů, pořadí, vzorků pro oba režimy a odkazů na tiskové varianty. Profilům zachovat aliasy `default ↔ plum` a `rose ↔ pink`. Rozšířit [omezení databáze](../../packages/db/src/schema.ts) o `lime` a `mono`. Staré `slate` ponechat čitelné u dříve uložených profilů. Styly uplatnit i na nabídky a dialogy vykreslené mimo hlavní panel.
3. **Zachovat uživatelské barvy.** [Štítky](../../packages/db/src/invoices.ts) ukládají HEX. U nových předvoleb doporučuji navíc volitelný klíč palety. Ručně zadaná černá tak zůstane černá, zatímco `mono` se ve tmě obrátí. Pro starší či importované hodnoty zachovat přesný HEX, při malém kontrastu přidat obrys a čitelný text. Zachovat také původní hodnotu pro kontrolu souběžných úprav.
4. **Ověřit integraci.** Rozšířit [test profilů](../../apps/app/tests/profile-colors.spec.ts) o vlastní fotku u výchozího profilu, návrat z náhledu, klávesnici a úzký displej. Zkontrolovat vlastní HEX, nezávislé uložení všech tří voleb, všechny šablony a shodu starých revizí před změnou a po ní.

### Výsledky kontroly návrhu

[WCAG 2.2 pro text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) vyžaduje u běžného textu alespoň 4,5 : 1. [Důležité grafické prvky](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) potřebují alespoň 3 : 1 vůči sousední ploše. [Samotná barva](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) nemá být jediným nositelem významu. Návrhových 44 px pro dotyk ponechává rezervu proti [minimu 24 px s výjimkami](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

| Nejnižší naměřený poměr            | Světlý režim | Tmavý režim |
| ---------------------------------- | -----------: | ----------: |
| Text hlavního tlačítka a iniciály  |     4,86 : 1 |    4,92 : 1 |
| Fajfka na vzorku                   |     5,54 : 1 |    5,54 : 1 |
| Aktivní navigace                   |     6,30 : 1 |    5,59 : 1 |
| Text štítku                        |     6,08 : 1 |    5,05 : 1 |
| Rámeček fotky                      |     3,39 : 1 |    5,22 : 1 |
| Obrys zvonku vůči záhlaví          |     3,39 : 1 |    5,22 : 1 |
| Okraj sloupce vůči kartě, obě řady |     3,21 : 1 |    3,43 : 1 |
| Barevný text na papíře             |     7,05 : 1 |    7,05 : 1 |

V kořeni repozitáře po instalaci závislostí a Chromia pro Playwright spusťte `node docs/brand/overit-paletu.mjs`. Skript načte výsledné barvy, složí průhledné vrstvy v sRGB a porovná nezaokrouhlené hodnoty. Prošlo všech 1 066 kontrol, tedy 13 voleb × 2 režimy × 41 porovnání. U sloupců se hodnotí viditelný okraj proti pozadí. Skript vypisuje i světlé výplně, které samotné limit nesplní. Pro vzájemný rozdíl výplní obou řad se používá stávající interní mez 2 : 1. Měření se týká prototypu při výchozím tónování. Reálný tisk, přístupnost celé aplikace a kombinace vlastních barev vyžadují samostatnou kontrolu.

### Rozlišitelnost barev

U všech 78 dvojic vzorků jsem v obou režimech porovnal vzdálenost v [OKLab](https://www.w3.org/TR/css-color-4/#color-difference-OK). Čím nižší hodnota, tím podobnější barvy. Nejmenší vzdálenost v běžném zobrazení se proti předchozímu návrhu zvýšila z 0,085 na 0,111 ve světle a z 0,065 na 0,110 ve tmě.

V náhledu lze zapnout orientační simulaci protanopie, deuteranopie a tritanopie podle [Machada a kol.](https://doi.org/10.1109/TVCG.2009.113) s [maticemi](https://github.com/njsmith/colorspacious/blob/master/colorspacious/cvd.py) pro plnou intenzitu v lineárním RGB. Při porovnání všech simulovaných dvojic si v původním návrhu byly nejblíž Ostružina a Borůvka při deuteranopii ve tmě (0,010). Teď jsou si nejbližší Mandarinka a Dračí ovoce při tritanopii ve tmě (0,048). Tato čísla slouží jen k porovnání návrhů. Pro spolehlivý výběr jsou stále důležité názvy, fajfka a obrys vybrané barvy.
