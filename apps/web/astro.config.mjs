// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { prepareBranding } from "./scripts/branding.mjs";

export default defineConfig({
  site: "https://cinkbot.cz",
  trailingSlash: "never",
  devToolbar: { enabled: false },
  integrations: [
    sitemap({ filter: (url) => new URL(url).pathname !== "/znacka" }),
    {
      name: "cinkbot-branding",
      hooks: {
        "astro:config:setup": async ({ command, addWatchFile }) => {
          if (command === "dev" || command === "build") await prepareBranding(addWatchFile);
        },
      },
    },
  ],
  vite: { plugins: [tailwindcss()] },
});
