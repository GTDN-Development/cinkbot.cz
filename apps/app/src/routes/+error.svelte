<script lang="ts">
  import { page } from "$app/state";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  const missing = $derived(page.status === 404);
  const title = $derived(missing ? "Stránka není dostupná" : "Stránku se nepodařilo otevřít");
</script>

<svelte:head>
  <title>{title} · Cinkbot</title>
</svelte:head>
<main class="grid min-h-dvh place-items-center px-5">
  <Empty.Root>
    <Empty.Header>
      <Empty.Media><img src={symbol} alt="Cinkbot" width="36" height="36" /></Empty.Media>
      <Empty.Title><h1>{title}</h1></Empty.Title>
      <Empty.Description>
        {missing
          ? "Odkaz už neplatí nebo k této stránce nemáte přístup."
          : "Zkuste to prosím znovu za chvíli."}
      </Empty.Description>
    </Empty.Header>
    <Empty.Content>
      <Button href="/" class="max-md:h-11">Zpět do aplikace</Button>
    </Empty.Content>
  </Empty.Root>
</main>
