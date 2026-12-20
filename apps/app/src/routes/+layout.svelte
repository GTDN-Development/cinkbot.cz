<script lang="ts">
  import { navigating } from "$app/state";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import type { LayoutProps } from "./$types";
  import "../app.css";
  let { children }: LayoutProps = $props();
  let loading = $state(false);
  $effect(() => {
    if (!navigating.to || navigating.willUnload) {
      loading = false;
      return;
    }
    // Keep fast transitions quiet, including shallow list filters.
    const timer = setTimeout(() => (loading = true), 180);
    return () => clearTimeout(timer);
  });
</script>

<svelte:head>
  <link rel="icon" href={symbol} type="image/svg+xml" />
</svelte:head>

{#if loading}
  <div
    role="progressbar"
    aria-label="Načítám stránku"
    class="bg-primary/10 pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden"
  >
    <div class="progress bg-primary h-full w-2/5 motion-reduce:w-full"></div>
  </div>
{/if}

{@render children()}

<style>
  @media (prefers-reduced-motion: no-preference) {
    .progress {
      animation: loading 1.15s ease-in-out infinite;
    }
  }

  @keyframes loading {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }
</style>
