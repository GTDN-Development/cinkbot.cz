<script lang="ts">
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import type { LayoutProps } from "./$types";
  import "../app.css";
  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <link rel="icon" href={symbol} type="image/svg+xml" />
</svelte:head>

{@render children()}
