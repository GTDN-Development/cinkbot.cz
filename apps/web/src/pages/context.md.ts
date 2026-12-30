import type { APIRoute } from "astro";
import { guideResponse, markdownPath } from "../data/guides";
import { loginUrl } from "../site";

export const GET: APIRoute = ({ site }) => {
  const guide = (slug: string) => new URL(markdownPath(`docs/${slug}`), site);
  return guideResponse(
    `# Cinkbot pro AI agenty

[Cinkbot](${new URL("/index.md", site)}) je česká open source fakturace pro OSVČ a malé firmy. Faktury se vystavují v českých korunách. Přehled vrací částky v haléřích (1 Kč = 100 haléřů).

## Než začnete

Ujasněte si, zda má vzniknout návrh v chatu, uložený koncept, vystavená faktura nebo e-mail zákazníkovi. Ověřte odběratele a částku. U plátce DPH také sazbu a to, zda cena zahrnuje daň. Pokud uživatel žádá jen o radu, stačí [nápověda](${new URL("/llms.txt", site)}).

## Připojení a oprávnění

Server MCP je na \`${new URL("/mcp", loginUrl)}\` (Streamable HTTP, OAuth). Při [připojení](${guide("pripojeni")}) uživatel vybere jeden fakturační profil. Hesla ani ověřovací kódy do chatu nepatří.

Vlastník spravuje profil a tým. Fakturant může vystavovat faktury a zapisovat úhrady. Účetní může exportovat a zamykat doklady. Používejte jen nástroje dostupné pro aktuální [roli](${guide("tym-a-pristupy")}) a udělená [oprávnění](${guide("opravneni")}).

Vystavení, odeslání faktury a odeslání upomínky mají oddělená oprávnění. Cinkbot při těchto akcích nevyžaduje další potvrzení. Proveďte jen požadovaný krok. Pokud se spojení přeruší, před opakováním ověřte stav dokladu.

## Příklady zadání

- „Kolik mi ještě dluží?“ Použijte \`read_dashboard\` s oprávněním \`dashboard:read\`. Odlište celkový nedoplatek od částky po splatnosti.
- „Kolik mi přišlo minulý měsíc?“ Pro součet použijte \`read_dashboard\` s \`period=previousMonth\`. Pro jednotlivé úhrady a vratky volejte \`read_invoice_activity_rows\` s týmž obdobím a \`kind=received\`. Rozhoduje datum úhrady.
- „Co mám nepřečteného?“ S oprávněním \`notifications:read\` použijte \`list_notifications\` s \`unreadOnly=true\`. Výpis zahrnuje upozornění k fakturám a ponechá je nepřečtená. Bankovní avíza zůstávají v aplikaci.
- „Ulož kopii faktury do konceptů.“ Použijte \`prepare_invoice_copy\` a \`save_invoice_draft\`. Číslo dokladu vznikne až při [vystavení](${guide("faktury")}).
- „Napiš mi sem upomínku.“ Zjistěte zbývající dluh z faktury a připravte text v chatu. Zprávu neodesílejte. Před případným [odesláním](${guide("uhrady-a-upominky")}) ověřte, jestli platba mezitím nedorazila.

[Další příklady pro agenty](${guide("agenti")}) · [Celá nápověda](${new URL("/llms-full.txt", site)})
`,
    "markdown"
  );
};
