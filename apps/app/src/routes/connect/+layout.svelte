<script lang="ts">
  import Brand from "#lib/components/Brand.svelte";
  import ThemeSwitcher from "#lib/components/ThemeSwitcher.svelte";
  import * as Card from "@cinkbot/ui/card";
  import type { LayoutProps } from "./$types";
  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <title>Připojení aplikace · Cinkbot</title>
</svelte:head>
<main class="flex min-h-dvh items-center justify-center px-4 py-6 sm:py-10">
  <div class="grid w-full max-w-md min-w-0 justify-items-center gap-6">
    <Brand width={124} />
    <Card.Root class="w-full min-w-0 max-sm:[--card-spacing:1rem]">
      {@render children()}
    </Card.Root>
    <ThemeSwitcher />
  </div>
</main>
