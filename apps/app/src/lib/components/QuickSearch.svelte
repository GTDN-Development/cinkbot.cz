<script lang="ts">
  import { ArrowRight, Search, X } from "@lucide/svelte";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { Kbd } from "@cinkbot/ui/kbd";
  import { labels, viewHref, type View } from "../navigation.ts";

  let { profileId, owner, view }: { profileId: string; owner: boolean; view: View } = $props();

  let open = $state(false);
  let query = $state("");
  let results: HTMLElement;
  let input: HTMLInputElement | null = $state(null);

  function normalize(value: string) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  }

  const matches = $derived(
    (Object.keys(labels) as View[]).filter((page) => {
      if (!owner && (page === "supplier" || page === "bank")) return false;
      const section = ["supplier", "bank", "team", "account"].includes(page) ? "Nastavení" : "";
      return normalize(section + " " + labels[page]).includes(normalize(query));
    })
  );

  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      if (!open && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      if (!event.repeat) open = !open;
    }
  }

  function move(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const links = Array.from(results.querySelectorAll("a"));
    if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      links[0]?.click();
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const controls = [input, ...links];
      const index = controls.findIndex((control) => control === event.target);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      controls[(index + delta + controls.length) % controls.length]?.focus();
    }
  }
</script>

<svelte:document onkeydown={shortcut} />

<Dialog.Root
  bind:open
  onOpenChangeComplete={(visible) => {
    if (!visible) query = "";
  }}
>
  <Dialog.Trigger
    aria-label="Hledat v navigaci"
    aria-keyshortcuts="Control+k Meta+k"
    title="Hledat v navigaci (Ctrl / ⌘ K)"
    class={buttonVariants({
      variant: "outline",
      class:
        "justify-start gap-2 text-muted-foreground transition-colors max-lg:size-11 max-lg:justify-center max-lg:border-none max-lg:px-0 max-lg:shadow-none lg:w-56 lg:max-xl:size-9 lg:max-xl:justify-center lg:max-xl:border-none lg:max-xl:px-0 lg:max-xl:shadow-none xl:w-66",
    })}
  >
    <Search class="max-lg:size-5" />
    <span class="hidden flex-1 text-left font-normal lg:block lg:max-xl:hidden">
      Hledat v navigaci
    </span>
    <Kbd class="hidden lg:inline-flex lg:max-xl:hidden">⌘ K</Kbd>
  </Dialog.Trigger>
  <Dialog.Content
    class="max-h-[85dvh] grid-rows-[auto_auto_minmax(0,1fr)] gap-4"
    showCloseButton={false}
  >
    <Dialog.Header>
      <Dialog.Title>Hledat v navigaci</Dialog.Title>
      <Dialog.Description class="sr-only">
        Šipkami vyberte stránku. Klávesou Enter ji otevřete.
      </Dialog.Description>
    </Dialog.Header>
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        bind:ref={input}
        bind:value={query}
        type="search"
        placeholder="Hledat stránku"
        aria-label="Hledat stránku"
        autocomplete="off"
        onkeydown={move}
      />
      <InputGroup.Addon><Search /></InputGroup.Addon>
    </InputGroup.Root>
    <nav
      bind:this={results}
      aria-label="Výsledky hledání"
      class="-mx-1 grid overflow-y-auto px-1 pb-1"
    >
      {#each matches as page (page)}
        <a
          class="focus-visible:bg-secondary flex min-h-11 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted focus-visible:outline-none aria-[current=page]:font-semibold md:min-h-9"
          aria-current={view === page ? "page" : undefined}
          href={viewHref(profileId, page)}
          onkeydown={move}
          onclick={() => (open = false)}
        >
          {labels[page]}
          {#if page === matches[0]}<ArrowRight class="ml-auto size-4 text-muted-foreground" />{/if}
        </a>
      {:else}
        <p role="status" class="p-3 text-center text-muted-foreground">
          Žádná stránka neodpovídá hledání.
        </p>
      {/each}
    </nav>
    <Dialog.Close
      aria-label="Zavřít"
      class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "absolute top-4 right-4" })}
    >
      <X />
    </Dialog.Close>
  </Dialog.Content>
</Dialog.Root>
