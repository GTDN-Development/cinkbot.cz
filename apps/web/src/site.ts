const hosted = "https://app.cinkbot.cz";
const appOrigin = new URL(
  import.meta.env.PUBLIC_APP_URL || (import.meta.env.DEV ? "http://127.0.0.1:5174" : hosted)
).origin;

export const loginUrl = new URL("/", appOrigin).href;
export const registerUrl = new URL("/registrace", appOrigin).href;
export const prelaunchRobots = "noindex, nofollow, noimageindex, nosnippet";

// Markdown files are usable on their own. Point app links and MCP examples at this installation.
export function withAppOrigin(content: string) {
  return content.replaceAll(hosted + "/", () => appOrigin + "/");
}

// Deployments without a public repository can omit the source links.
export const repositoryUrl =
  import.meta.env.PUBLIC_REPOSITORY_URL?.trim().replace(/\/+$/, "") || undefined;
export const contactUrl = "https://www.gtdn.online/kontakt";
