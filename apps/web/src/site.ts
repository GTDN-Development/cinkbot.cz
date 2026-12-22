const appOrigin =
  import.meta.env.PUBLIC_APP_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:5174" : "https://cinkbot-production.up.railway.app");

export const loginUrl = new URL("/", appOrigin).href;
export const registerUrl = new URL("/registrace", appOrigin).href;
