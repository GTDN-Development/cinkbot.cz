const appOrigin =
  import.meta.env.PUBLIC_APP_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:5174" : "https://app.cinkbot.cz");

export const loginUrl = new URL("/", appOrigin).href;
export const registerUrl = new URL("/registrace", appOrigin).href;
export const mcpUrl = new URL("/mcp", appOrigin).href;

// Deployments without a public repository can omit the source links.
export const repositoryUrl =
  import.meta.env.PUBLIC_REPOSITORY_URL?.trim().replace(/\/+$/, "") || undefined;
export const contactUrl = "https://www.gtdn.online/kontakt";
