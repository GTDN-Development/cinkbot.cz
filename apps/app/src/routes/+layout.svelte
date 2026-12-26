<script lang="ts">
  import { navigating, page } from "$app/state";
  import { isAppPage } from "#lib/pwa.ts";
  import { initTheme } from "#lib/theme.svelte.ts";
  import appleIcon from "@cinkbot/ui/brand/apple-touch-icon.png?no-inline";
  import favicon from "@cinkbot/ui/brand/favicon.svg?no-inline";
  import faviconIco from "@cinkbot/ui/brand/favicon.ico?no-inline";
  import type { LayoutProps } from "./$types";
  import "../app.css";
  let { children }: LayoutProps = $props();
  initTheme();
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
  <link rel="icon" href={faviconIco} sizes="16x16 24x24 32x32 48x48 64x64" />
  <link rel="icon" href={favicon} type="image/svg+xml" sizes="any" />
  <link rel="apple-touch-icon" href={appleIcon} sizes="180x180" />
  {#if isAppPage(page.url.pathname)}
    <link rel="manifest" href="/manifest.webmanifest" />
    <meta name="theme-color" content="#2a1832" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Cinkbot" />
  {/if}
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
