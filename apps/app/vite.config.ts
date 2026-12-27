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
              // Keep shared icons in one client chunk instead of dozens of tiny requests.
              groups: [{ name: "icons", test: /@lucide\/svelte\// }],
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
