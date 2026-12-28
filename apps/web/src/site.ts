const appOrigin =
  import.meta.env.PUBLIC_APP_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:5174" : "https://app.cinkbot.cz");

export const loginUrl = new URL("/", appOrigin).href;
export const registerUrl = new URL("/registrace", appOrigin).href;

// Enable the source and self-hosting links together once the repository is public.
export const repositoryUrl = import.meta.env.PUBLIC_REPOSITORY_URL?.replace(/\/+$/, "");
export const contactUrl = "https://www.gtdn.online/kontakt";
