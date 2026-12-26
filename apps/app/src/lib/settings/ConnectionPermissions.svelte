<script lang="ts">
  import { Info, X } from "@lucide/svelte";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { labels, type connectionAccess } from "../integration-permissions.ts";
  import ImportReadHint from "../components/ImportReadHint.svelte";

  let {
    name,
    detail,
    access,
    mcp,
    profileRead,
  }: {
    name: string;
    detail: string;
    access: ReturnType<typeof connectionAccess>;
    mcp: boolean;
    profileRead: boolean;
  } = $props();
  let trigger = $state<HTMLButtonElement | null>(null);
</script>

<Dialog.Root>
  <Dialog.Trigger
    bind:ref={trigger}
    class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "max-md:size-11" })}
    aria-label={"Zobrazit oprávnění " + name + " · " + detail}
    title="Zobrazit oprávnění"
  >
    <Info />
  </Dialog.Trigger>
  <Dialog.Content
    showCloseButton={false}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      trigger?.focus({ preventScroll: true });
    }}
    class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-4 p-0 wrap-anywhere sm:max-w-lg"
  >
    <Dialog.Header class="gap-1 px-5 pt-5 pr-16 text-left">
      <Dialog.Title>Oprávnění aplikace {name}</Dialog.Title>
      <Dialog.Description>{detail}</Dialog.Description>
    </Dialog.Header>
    <Dialog.Close
      class={buttonVariants({
        variant: "ghost",
        size: "icon-sm",
        class: "absolute top-3 right-3 max-md:size-11",
      })}
    >
      <X /><span class="sr-only">Zavřít</span>
    </Dialog.Close>
    <div class="grid min-w-0 content-start gap-5 overflow-y-auto overscroll-contain border-t p-5">
      {#if access.restricted.length}
        <div class="grid gap-1">
          <h3 class="font-semibold">
            {access.disabled ? "Aplikace je zakázaná" : "Omezeno vaší rolí"}
          </h3>
          <p class="text-muted-foreground">
            Tato oprávnění jste udělili, ale aplikace je teď nemůže použít.
          </p>
          {#if access.needsReconnect}
            <p class="text-muted-foreground">
              Aby aplikace mohla dál obnovovat přístup na pozadí, připojte ji znovu s oprávněními
              pro svou současnou roli.
            </p>
          {/if}
          <ul class="list-disc space-y-1 pl-4 marker:text-muted-foreground">
            {#each access.restricted as scope (scope)}
              <li>{labels[scope]}</li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if access.missing.length}
        <div class="rounded-lg bg-muted p-3">
          <ImportReadHint missing={access.missing} {mcp} {profileRead} />
          <p class="mt-2 text-muted-foreground">
            V aplikaci znovu připojte Cinkbot ke stejnému profilu. V části Zápis povolte import
            faktur, zvolte „Doplnit čtení pro import“ a potvrďte přístup. Pokud volba chybí,
            aplikace musí o čtení požádat.
          </p>
        </div>
      {/if}
      {#each access.sections as group (group.id)}
        <section>
          <h3 class="mb-1.5 font-semibold">{group.title}</h3>
          <ul class="list-disc space-y-1.5 pl-4 marker:text-muted-foreground">
            {#each group.scopes as scope (scope)}
              <li>{labels[scope]}</li>
            {/each}
          </ul>
        </section>
      {:else}
        <p>Aktuálně bez přístupu</p>
      {/each}
    </div>
  </Dialog.Content>
</Dialog.Root>
