import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [svelte({ configFile: false })],
  build: {
    ssr: "src/index.ts",
    target: "node24",
    // Bundle Svelte templates and assets, but let Node load the shared TS
    // packages with their own dependencies (including native image bindings).
    rolldownOptions: { external: [/^@cinkbot\/(?:db|core)(?:$|\/)/] },
  },
  ssr: { noExternal: ["@cinkbot/documents", "@cinkbot/ui"] },
});
