<script lang="ts">
  import { page } from "$app/state";
  import { isAppPage, offlineMessage } from "#lib/pwa.ts";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import appIcon from "@cinkbot/ui/brand/app-icon.svg?inline";
  // A page data request can fail while the browser still reports a connection.
  // Use that signal for the message only. A plain link always retries with GET.
  const canRetry = $derived(page.status >= 500 && isAppPage(page.url.pathname));
  const offline = $derived(canRetry && typeof window !== "undefined" && !navigator.onLine);
  const missing = $derived(page.status === 404);
  const title = $derived(
    offline
      ? offlineMessage.title
      : missing
        ? "Stránka není dostupná"
        : "Stránku se nepodařilo otevřít"
  );
</script>

<svelte:head>
  <title>{title} · Cinkbot</title>
</svelte:head>
<main class="grid min-h-dvh place-items-center px-5">
  <Empty.Root>
    <Empty.Header>
      <Empty.Media>
        {#if offline}
          <img src={appIcon} alt="Cinkbot" width="64" height="64" class="rounded-2xl" />
        {:else}
          <img src={symbol} alt="Cinkbot" width="36" height="36" />
        {/if}
      </Empty.Media>
      <Empty.Title><h1>{title}</h1></Empty.Title>
      <Empty.Description>
        {offline
          ? offlineMessage.description
          : missing
            ? "Odkaz už neplatí nebo k této stránce nemáte přístup."
            : "Zkuste to prosím znovu za chvíli."}
      </Empty.Description>
    </Empty.Header>
    <Empty.Content>
      {#if canRetry}
        <Button
          href={page.url.pathname + page.url.search}
          data-sveltekit-reload
          class="max-md:h-11"
        >
          {offlineMessage.retry}
        </Button>
      {/if}
      {#if !canRetry || (!offline && page.url.pathname !== "/")}
        <Button href="/" variant={canRetry ? "link" : "default"} class="max-md:h-11">
          Zpět do aplikace
        </Button>
      {/if}
    </Empty.Content>
  </Empty.Root>
</main>
