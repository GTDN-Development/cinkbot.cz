import type { oauthScopes } from "@cinkbot/core";

export type Scope = (typeof oauthScopes)[number];

export const groups = [
  { id: "read", title: "Čtení" },
  { id: "write", title: "Zápis" },
  { id: "send", title: "Odesílání" },
  { id: "background", title: "Přístup na pozadí" },
] as const;

// Keep the group and the short summary explicit for every new permission.
export const summary: Record<Scope, [(typeof groups)[number]["id"], string]> = {
  "settings:read": ["read", "nastavení faktur a daní"],
  "settings:write": ["write", "nastavení faktur a daní"],
  "preferences:read": ["read", "moje předvolby"],
  "preferences:write": ["write", "moje předvolby"],
  "bank:read": ["read", "nastavení banky"],
  "bank:write": ["write", "nastavení banky"],
  "team:read": ["read", "tým a pozvánky"],
  "team:write": ["write", "tým a pozvánky"],
  "security:read": ["read", "moje propojení"],
  "security:write": ["write", "moje propojení"],
  "directory:read": ["read", "kontakty a ceník"],
  "dashboard:read": ["read", "přehled"],
  "notifications:read": ["read", "upozornění"],
  "supplier:read": ["read", "fakturační profil"],
  "supplier:write": ["write", "fakturační profil"],
  "invoice:read": ["read", "faktury a exporty"],
  "invoice:emails:read": ["read", "historie e-mailů"],
  "invoice:payments:read": ["read", "úhrady"],
  "invoice:notes:read": ["read", "interní poznámky"],
  "directory:write": ["write", "kontakty a ceník"],
  "invoice:payments:write": ["write", "úhrady"],
  "invoice:locks:write": ["write", "zámky dokladů"],
  "invoice:notes:write": ["write", "poznámky"],
  "invoice:write": ["write", "vystavování faktur"],
  "invoice:corrections:write": ["write", "opravy faktur"],
  "invoice:credits:write": ["write", "dobropisy a storna"],
  "invoice:recurring:write": ["write", "pravidelné faktury"],
  "invoice:send": ["send", "faktury e-mailem"],
  "invoice:remind": ["send", "upomínky e-mailem"],
  offline_access: ["background", "bez opakovaného přihlašování"],
};

export function describe(scopes: Scope[]) {
  if (scopes.length === 0) return "Vaše role tuto činnost neumožňuje.";
  const list = scopes.map((scope) => summary[scope][1]);
  if (scopes.length > 3 && summary[scopes[0]][0] === "write" && scopes.includes("invoice:write"))
    return "Vystavování faktur a další změny";
  if (
    scopes.length > 3 &&
    summary[scopes[0]][0] === "read" &&
    scopes.includes("invoice:read") &&
    scopes.includes("directory:read")
  )
    return "Kontakty, faktury a další údaje";
  if (scopes.length === 2 && summary[scopes[0]][0] === "send") return "Faktury a upomínky e-mailem";
  const line = list.slice(0, 3).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1) + (list.length > 3 ? "…" : "");
}

export const labels: Record<Scope, string> = {
  "settings:read": "Číst nastavení faktur a účetnictví",
  "settings:write": "Měnit vzhled, číslování a účetní nastavení",
  "preferences:read": "Číst moje předvolby a ranní souhrn",
  "preferences:write": "Měnit moje předvolby a ranní souhrn",
  "bank:read": "Číst nastavení banky",
  "bank:write": "Navrhovat změny bankovních účtů a avíz",
  "team:read": "Číst členy týmu a pozvánky",
  "team:write": "Navrhovat změny v týmu",
  "security:read": "Číst moje propojení a jejich oprávnění",
  "security:write": "Navrhovat změny oprávnění mých propojení",
  "directory:read": "Číst kontakty a ceník",
  "directory:write": "Přidávat, upravovat a archivovat kontakty a položky ceníku",
  "dashboard:read": "Číst přehled fakturace",
  "notifications:read": "Číst moje upozornění k fakturám",
  "supplier:read": "Číst fakturační profil",
  "supplier:write": "Měnit údaje dodavatele ve fakturačním profilu",
  "invoice:read": "Číst faktury a koncepty a exportovat vystavené doklady",
  "invoice:emails:read": "Číst historii e-mailů s fakturami a upomínkami",
  "invoice:payments:read": "Číst jednotlivé úhrady faktur",
  "invoice:payments:write": "Zapisovat a rušit úhrady faktur",
  "invoice:locks:write": "Zamykat a odemykat vystavené doklady",
  "invoice:notes:read": "Číst interní poznámky u dokladů",
  "invoice:notes:write": "Přidávat a upravovat vlastní interní poznámky",
  "invoice:write": "Spravovat koncepty a štítky, importovat a vystavovat faktury",
  "invoice:corrections:write": "Opravovat vystavené faktury",
  "invoice:recurring:write": "Spravovat pravidelné faktury",
  "invoice:credits:write": "Vystavovat dobropisy a storno faktury",
  "invoice:send": "Odesílat faktury e-mailem",
  "invoice:remind": "Odesílat upomínky e-mailem",
  offline_access: "Obnovovat přístup bez dalšího přihlášení",
};
export const descriptions: Partial<Record<Scope, string>> = {
  "settings:read":
    "Zahrnuje výchozí hodnoty, texty e-mailů, další číslo faktury a nastavení daní a účetnictví.",
  "settings:write":
    "Aplikace může bez dalšího potvrzení měnit šablony, logo a razítko, číselnou řadu, předvolby nových faktur a účetní nastavení.",
  "preferences:read":
    "Aplikace uvidí výchozí zobrazení a zvolené druhy upozornění v tomto profilu.",
  "preferences:write":
    "Aplikace může změnit výchozí zobrazení a zapnout nebo vypnout zasílání ranního souhrnu na váš e-mail.",
  "bank:read":
    "Aplikace uvidí čísla účtů, jejich štítky a nastavení avíz. Neuvidí přeposílací adresy, zůstatky ani platby.",
  "bank:write":
    "Změnu účtů, připojení banky nebo automatického párování musíte potvrdit heslem v Cinkbotu.",
  "team:read": "Zahrnuje jména, e-mailové adresy a role členů i rozpracované pozvánky.",
  "team:write": "Pozvání, změnu role nebo odebrání přístupu musíte potvrdit heslem v Cinkbotu.",
  "security:read":
    "Aplikace uvidí názvy, oprávnění a poslední použití vašich propojení v tomto profilu.",
  "security:write":
    "Zrušení propojení i úpravu oprávnění v mezích původního souhlasu musíte potvrdit heslem v Cinkbotu.",
  offline_access:
    "Aplikace si může přístup průběžně obnovovat. Kdykoli ho můžete odebrat v Nastavení v části Moje propojení.",
  "directory:read":
    "Aplikace uvidí také kontaktní údaje a poznámky. Podle IČO může vyhledat veřejné údaje v ARES.",
  "directory:write":
    "Ke změně e-mailu odběratele s aktivním automatickým odesíláním potřebuje aplikace i oprávnění odesílat faktury.",
  "supplier:read":
    "Aplikace uvidí název, IČO, DIČ, registraci, režim DPH, adresu a kontakty dodavatele. Podle IČO může vyhledat veřejné údaje v ARES.",
  "supplier:write":
    "Vyžaduje čtení profilu. Změny platí pro nové i pravidelné faktury a pro e-mail na odpovědi. Vystavené doklady zůstanou beze změny. Tímto oprávněním nelze měnit bankovní účty ani číslování.",
  "dashboard:read":
    "Aplikace uvidí součty faktur a úhrad, dlužné částky, termíny splatnosti, poslední faktury a jména kontaktů s nejvyšším obratem i neaktivních kontaktů.",
  "notifications:read":
    "Aplikace uvidí čísla faktur, dlužné částky po upomínce, potíže s doručením, názvy a chyby pravidelných faktur i stav přečtení upozornění. Neuvidí bankovní avíza ani nastavení ranního souhrnu. Čtením se upozornění neoznačí jako přečtená.",
  "invoice:read":
    "Aplikace uvidí fakturační údaje, částky, starší verze dokladů a celkový stav úhrady faktur včetně počtu plateb a vratek. Uvidí také štítky, součty a průměrný termín úhrady podle kontaktů, šablony pravidelných faktur a plánované částky. Může exportovat vystavené faktury.",
  "invoice:emails:read":
    "Aplikace uvidí příjemce, předměty, celé texty zpráv a stav odeslání včetně dlužných částek v upomínkách.",
  "invoice:payments:read":
    "Aplikace uvidí částky, data a způsoby jednotlivých úhrad včetně poznámek a zrušených záznamů.",
  "invoice:payments:write":
    "Aplikace může bez dalšího potvrzení měnit stav úhrady faktur v Cinkbotu. Peníze se tím nepřevádějí.",
  "invoice:locks:write":
    "Aplikace může zamknout doklad proti úpravám i odemknout doklad zamčený jiným členem týmu.",
  "invoice:notes:read":
    "Aplikace uvidí texty interních poznámek členů týmu včetně autorů a času zápisu.",
  "invoice:notes:write":
    "Aplikace může vaším jménem psát poznámky pro tým a měnit i vaše dřívější poznámky.",
  "invoice:write":
    "Aplikace uvidí aktuální údaje dodavatele a uložené účty. Může vaším jménem bez dalšího potvrzení vystavovat faktury, přidávat a odebírat štítky na dokladech a importovat historické doklady i s účtem mimo profil. Se čtením faktur může také měnit názvy a barvy štítků v celém profilu a mazat nepoužité štítky.",
  "invoice:corrections:write":
    "Aplikace může bez dalšího potvrzení změnit i částku nebo bankovní účet na vystavené faktuře. Při povoleném čtení může také hromadně opravit čísla, variabilní symboly a údaje odběratele. Se čtením faktur a fakturačního profilu může hromadně opravit i dodavatele na dokladech. Původní verze zůstanou v historii.",
  "invoice:recurring:write":
    "Aplikace může nastavit, upravit i zastavit automatické vystavování. S oprávněním odesílat faktury může naplánovat i zasílání PDF. Šablony zůstanou v provozu i po odpojení aplikace. Náhled vyžaduje čtení kontaktů a faktur a oprávnění vystavovat faktury.",
  "invoice:credits:write":
    "Aplikace může vystavit samostatný doklad na část nebo celou výši faktury. Sníží tím zůstatek faktury. Peníze se tím nepřevádějí.",
  "invoice:send":
    "Aplikace uvidí předvyplněný e-mail a může bez dalšího potvrzení odeslat PDF i na jinou adresu, než má odběratel. Se správou pravidelných faktur může zapnout automatické odesílání na aktuální e-mail odběratele.",
  "invoice:remind":
    "Aplikace uvidí dlužnou částku, návrh zprávy s platebními údaji, příjemce, adresu pro odpověď a stav poslední upomínky. Po splatnosti může bez dalšího potvrzení poslat upomínku i na jinou adresu, než má odběratel.",
};

// Consent and connection details must describe the same capabilities. Show
// only effective permissions in the overview, keeping role restrictions separate.
const knownScopes = Object.keys(summary) as Scope[];
export function connectionAccess(
  {
    scopes,
    activeScopes,
    disabled,
  }: {
    disabled: boolean;
    scopes: string[];
    activeScopes: string[];
  },
  allowedScopes: string[]
) {
  const granted = knownScopes.filter((scope) => scopes.includes(scope));
  const restricted = granted.filter((scope) => disabled || !allowedScopes.includes(scope));
  const editable = granted.filter(
    (scope) => scope !== "offline_access" && !restricted.includes(scope)
  );
  // Refresh with the original permissions can fail after a role change.
  const needsReconnect = !disabled && restricted.length > 0 && scopes.includes("offline_access");
  const sectionScopes = knownScopes.filter(
    (scope) => activeScopes.includes(scope) && !(needsReconnect && scope === "offline_access")
  );
  const sections = sectionScopes.some((scope) => scope !== "offline_access")
    ? groups
        .map((group) => ({
          ...group,
          scopes: sectionScopes.filter((scope) => summary[scope][0] === group.id),
        }))
        .filter((group) => group.scopes.length)
    : [];
  return {
    sections,
    disabled,
    needsReconnect,
    restricted,
    editable,
  };
}
