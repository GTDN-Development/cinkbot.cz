# Vize Cinkbotu

**Vystavit. Poslat. Cink!**

Chceme, aby český živnostník nebo malá firma mohli vystavit fakturu přímo u zákazníka. Po úhradě mají hned vědět, která faktura je zaplacená.

Představte si Janu, která právě proškolila osmnáct lidí. Na telefonu zadá IČO odběratele, počet účastníků a cenu za osobu. Zkontroluje celkových 12 600 Kč a odešle PDF. Jakmile dorazí platba, uvidí v historii částku a čas úhrady.

## První verze

1. **Vystavit.** Nastavit dodavatele a číselnou řadu, vybrat klienta nebo doplnit údaje z ARESu, zadat položky a před vystavením zkontrolovat výsledek.
2. **Poslat.** Vybrat šablonu a barvu, vygenerovat PDF s QR platbou, stáhnout ho nebo poslat e-mailem. Na dokladu má prostor značka dodavatele.
3. **Poznat úhradu.** Přijmout e-mailové avízo od banky. Automaticky přiřadit jen jednoznačnou platbu. Při rozdílu ukázat částky vedle sebe a počkat na rozhodnutí uživatele. Opakované avízo nesmí přidat druhou úhradu. Zvuk je volitelný.

Přednost má pohodlná práce na telefonu. Přehledy a pravidelné faktury mohou následovat. Evidenci nákladů a zálohové faktury zatím vynecháme.

## Proč zdarma

Cinkbot chceme sami používat a ukázat na něm, jak v GTDN navrhujeme a vyvíjíme software. Všechny funkce mají být zdarma bez limitu klientů. Počítáme s veřejnou registrací na cinkbot.cz, otevřeným zdrojovým kódem a provozem na vlastním serveru.

## Technický směr

Web stavíme v Astro. Pro samotnou aplikaci plánujeme SvelteKit, Better Auth a Drizzle s PostgreSQL. PDF má generovat Gotenberg. Webové rozhraní, API, MCP server i WebMCP mají používat stejné operace, validaci a oprávnění. Způsob ovládání nesmí změnit, čí fakturu lze vystavit nebo odeslat.
