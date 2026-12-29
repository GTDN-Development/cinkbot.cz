// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { prepareBranding } from "./scripts/branding.mjs";
import { writePublicMarkdown } from "./scripts/public-markdown.mjs";
import { guides } from "./src/data/guides";
import { site } from "./src/data/links";

export default defineConfig({
  site,
  trailingSlash: "never",
  devToolbar: { enabled: false },
  integrations: [
    sitemap({
      filter: (url) => !["/404", "/znacka"].includes(new URL(url).pathname),
    }),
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
        PageTitle: "./src/components/docs/PageTitle.astro",
      },
    }),
    {
      name: "cinkbot-web",
      hooks: {
        "astro:config:setup": async ({ command, addWatchFile }) => {
          if (command === "dev" || command === "build") await prepareBranding(addWatchFile);
        },
        "astro:build:done": ({ dir }) => writePublicMarkdown(dir, new URL(site)),
      },
    },
  ],
  vite: { plugins: [tailwindcss()] },
});
