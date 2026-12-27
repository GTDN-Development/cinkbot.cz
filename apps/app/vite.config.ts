import tailwindcss from "@tailwindcss/vite";
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              // The workspace preloads both lists. Keep their URL parsers together
              // without pulling the form validators into the first request.
              groups: [
                { name: "icons", test: /@lucide\/svelte\// },
                {
                  name: "filters",
                  test: /\/lib\/(?:directory\/filters|invoices\/list-filters)\.ts$/,
                },
              ],
            },
          },
        },
      },
    },
  },
  server: { fs: { allow: ["../../packages/ui/src"] } },
  ssr: { noExternal: ["bits-ui"] },
  plugins: [
    tailwindcss(),
    sveltekit({
      adapter: adapter(),
      experimental: { remoteFunctions: true },
      compilerOptions: { experimental: { async: true } },
    }),
  ],
});
