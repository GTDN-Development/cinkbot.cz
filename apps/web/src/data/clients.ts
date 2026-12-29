import ChatGPT from "../assets/mcp/openai.svg";
import Claude from "../assets/mcp/claude-color.svg";
import Grok from "../assets/mcp/grok.svg";
import Cursor from "../assets/mcp/cursor.svg";
import Codex from "../assets/mcp/codex-color.svg";
import { mcpUrl } from "../site";

export const clients = [
  {
    name: "ChatGPT",
    id: "mcp-chatgpt",
    icon: ChatGPT,
    help: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
    instruction:
      "V nabídce Plugins zvolte + → Add custom MCP server. Zadejte název Cinkbot, vložte adresu a vyberte OAuth. Potvrďte volbou Create as a plugin.",
  },
  {
    name: "Claude",
    id: "mcp-claude",
    icon: Claude,
    help: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    instruction:
      "V nabídce Connectors přidejte vlastní konektor. Vložte adresu a zvolte OAuth → Automatic registration (DCR).",
  },
  {
    name: "Grok Bot",
    id: "mcp-grok",
    icon: Grok,
    help: "https://docs.grok.com/grok-bot/computer-and-apps",
    instruction:
      "Na počítači v nabídce Connect apps přidejte konektor Remote HTTPS. Vložte adresu, zvolte Add plugin a pak Authenticate. Přístup sdílejí všichni boti v účtu.",
  },
  {
    name: "Cursor",
    id: "mcp-cursor",
    icon: Cursor,
    help: "https://docs.grok.com/build/agents-window/mcp",
    instruction:
      "V souboru .cursor/mcp.json přidejte do mcpServers tuto položku. Ostatní servery ponechte.",
    snippet: `"cinkbot": { "url": "${mcpUrl}" }`,
  },
  {
    name: "Codex",
    id: "mcp-codex",
    icon: Codex,
    help: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
    instruction:
      "V terminálu přidejte server tímto příkazem. Pokud se přihlášení nespustí, zadejte codex mcp login cinkbot.",
    snippet: `codex mcp add cinkbot --url ${mcpUrl}`,
  },
];
