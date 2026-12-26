import type { PageData } from "./$types";

export type Scope = PageData["scopes"][number];

export const groups = [
  { id: "read", title: "Čtení" },
  { id: "write", title: "Zápis" },
  { id: "send", title: "Odesílání" },
  { id: "background", title: "Přístup na pozadí" },
] as const;

// Keep the group and the short summary explicit for every new permission.
export const summary: Record<Scope, [(typeof groups)[number]["id"], string]> = {
  "directory:read": ["read", "kontakty a ceník"],
  "dashboard:read": ["read", "přehled"],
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
  "directory:read": "Číst kontakty a ceník",
  "directory:write": "Přidávat, upravovat a archivovat kontakty a položky ceníku",
  "dashboard:read": "Číst přehled fakturace",
  "invoice:read": "Číst faktury a koncepty",
  "invoice:emails:read": "Číst historii e-mailů s fakturami a upomínkami",
  "invoice:payments:read": "Číst jednotlivé úhrady faktur",
  "invoice:payments:write": "Zapisovat a rušit úhrady faktur",
  "invoice:locks:write": "Zamykat a odemykat vystavené doklady",
  "invoice:notes:read": "Číst interní poznámky u dokladů",
  "invoice:notes:write": "Přidávat a upravovat vlastní interní poznámky",
  "invoice:write": "Vytvářet, upravovat a mazat koncepty a vystavovat faktury",
  "invoice:corrections:write": "Opravovat vystavené faktury",
  "invoice:recurring:write": "Spravovat pravidelné faktury",
  "invoice:credits:write": "Vystavovat dobropisy a storno faktury",
  "invoice:send": "Odesílat faktury e-mailem",
  "invoice:remind": "Odesílat upomínky e-mailem",
  offline_access: "Obnovovat přístup bez dalšího přihlášení",
};
export const descriptions: Partial<Record<Scope, string>> = {
  offline_access:
    "Aplikace si může přístup průběžně obnovovat. Kdykoli ho můžete odebrat v Nastavení v části Moje propojení.",
  "directory:read": "Aplikace uvidí také kontaktní údaje a poznámky.",
  "dashboard:read":
    "Aplikace uvidí součty faktur a úhrad, dlužné částky, termíny splatnosti, poslední faktury a jména kontaktů s nejvyšším obratem i neaktivních kontaktů.",
  "invoice:read":
    "Aplikace uvidí fakturační údaje, částky, starší verze dokladů a celkový stav úhrady faktur. Uvidí také součty a průměrný termín úhrady podle kontaktů, šablony pravidelných faktur a plánované částky. Uvidí také štítky a může exportovat vystavené faktury.",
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
    "Aplikace může vystavit fakturu vaším jménem bez dalšího potvrzení, importovat historické faktury s původními údaji a spravovat štítky.",
  "invoice:corrections:write":
    "Aplikace může bez dalšího potvrzení změnit i částku nebo bankovní účet na vystavené faktuře. Při povoleném čtení může také hromadně opravit čísla, variabilní symboly a údaje odběratele. Původní verze zůstanou v historii.",
  "invoice:recurring:write":
    "Aplikace může nastavit, upravit i zastavit automatické vystavování faktur. Naplánované šablony zůstanou v provozu i po odpojení aplikace.",
  "invoice:credits:write":
    "Aplikace může vystavit samostatný doklad na část nebo celou výši faktury. Sníží tím zůstatek faktury. Peníze se tím nepřevádějí.",
  "invoice:send":
    "Aplikace uvidí předvyplněný e-mail a může bez dalšího potvrzení odeslat fakturu v PDF i na jinou adresu, než má odběratel.",
  "invoice:remind":
    "Aplikace uvidí dlužnou částku, návrh zprávy s platebními údaji, příjemce, adresu pro odpověď a stav poslední upomínky. Po splatnosti může bez dalšího potvrzení poslat upomínku i na jinou adresu, než má odběratel.",
};
