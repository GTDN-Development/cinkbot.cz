import { mcpUrl } from "../site";

export const clients = [
  {
    name: "ChatGPT",
    id: "mcp-chatgpt",
    help: "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
    instruction:
      "V nabídce Plugins zvolte + → Add custom MCP server. Zadejte název Cinkbot, vložte adresu a vyberte OAuth. Potvrďte volbou Create as a plugin.",
  },
  {
    name: "Claude",
    id: "mcp-claude",
    help: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    instruction:
      "V nabídce Connectors přidejte vlastní konektor. Vložte adresu a zvolte OAuth → Automatic registration (DCR).",
  },
  {
    name: "Grok Bot",
    id: "mcp-grok",
    help: "https://docs.grok.com/grok-bot/computer-and-apps",
    instruction:
      "Na počítači v nabídce Connect apps přidejte konektor Remote HTTPS. Vložte adresu, zvolte Add plugin a pak Authenticate. Přístup sdílejí všichni boti v účtu.",
  },
  {
    name: "Cursor",
    id: "mcp-cursor",
    help: "https://docs.grok.com/build/agents-window/mcp",
    instruction:
      "V souboru .cursor/mcp.json přidejte do mcpServers tuto položku. Ostatní servery ponechte.",
    snippet: `"cinkbot": { "url": "${mcpUrl}" }`,
  },
  {
    name: "Codex",
    id: "mcp-codex",
    help: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
    instruction:
      "V terminálu přidejte server tímto příkazem. Pokud se přihlášení nespustí, zadejte codex mcp login cinkbot.",
    snippet: `codex mcp add cinkbot --url ${mcpUrl}`,
  },
];
