// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { prepareBranding } from "./scripts/branding.mjs";
import { guides } from "./src/data/guides";

export default defineConfig({
  site: "https://cinkbot.cz",
  trailingSlash: "never",
  devToolbar: { enabled: false },
  integrations: [
    sitemap({ filter: (url) => new URL(url).pathname === "/" }),
    starlight({
      title: "Nápověda Cinkbot",
      defaultLocale: "root",
      locales: { root: { label: "Čeština", lang: "cs" } },
      sidebar: [{ label: "Nápověda", slug: "docs" }, ...guides],
      expressiveCode: { defaultProps: { wrap: true, preserveIndent: false } },
      customCss: ["./src/styles/docs.css"],
      components: {
        Head: "./src/components/docs/Head.astro",
        Search: "./src/components/docs/Search.astro",
        SiteTitle: "./src/components/docs/SiteTitle.astro",
        MarkdownContent: "./src/components/docs/Content.astro",
        SocialIcons: "./src/components/docs/AppLink.astro",
        EditLink: "./src/components/docs/MarkdownLink.astro",
      },
    }),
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
