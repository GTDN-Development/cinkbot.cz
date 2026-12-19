<script lang="ts">
  import logo from "@cinkbot/ui/brand/logo.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import * as Card from "@cinkbot/ui/card";
  import type { LayoutProps } from "./$types";
  import "../../app.css";
  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <title>Připojení aplikace · Cinkbot</title>
  <link rel="icon" href={symbol} type="image/svg+xml" />
</svelte:head>
<main class="flex min-h-dvh items-center justify-center px-4 py-10">
  <div class="grid w-full max-w-md min-w-0 justify-items-center gap-6">
    <img src={logo} alt="Cinkbot" width="124" />
    <Card.Root class="w-full min-w-0">
      {@render children()}
    </Card.Root>
  </div>
</main>
