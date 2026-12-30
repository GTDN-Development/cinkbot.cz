<script lang="ts">
  import { page } from "$app/state";
  import { flushSync, onMount, tick } from "svelte";
  import { ArrowDown, ArrowUp, CornerDownLeft, LoaderCircle, Search, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { Kbd, KbdGroup } from "@cinkbot/ui/kbd";
  import { searchDirectory } from "../directory.remote.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { records, resultLimit, shortcuts, type SearchHits } from "./quick-search.ts";
  import { fitPalette } from "./viewport.ts";

  let { data }: { data: WorkspaceData } = $props();

  let open = $state(false);
  let query = $state("");
  let results = $state<HTMLElement>();
  let input = $state<HTMLInputElement | null>(null);
  let hits = $state.raw<SearchHits>([]);
  let loading = $state(false);
  let retry = $state<() => void>();
  let highlighted = $state<string>();
  let openWhenReady = false;
  let modifier = $state("Ctrl");

  onMount(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) modifier = "⌘";
  });

  const url = $derived(page.shallow?.url ?? page.url);
  const local = $derived(
    shortcuts(
      data,
      url,
      query,
      page.route.id === "/p/[slug]/kontakty/[id]" ? page.data.customer : undefined
    )
  );
  const matches = $derived(records(data, url, query, hits));
  const command = $derived(
    local[0]?.items[0]?.label.localeCompare(query.trim(), "cs", { sensitivity: "base" }) === 0
  );
  const exactNumber = $derived(
    !command && hits[0]?.number?.toLowerCase() === query.trim().toLowerCase()
  );
  const groups = $derived(exactNumber ? [...matches, ...local] : [...local, ...matches]);
  const first = $derived(groups[0]?.items[0]);
  const count = $derived(groups.reduce((sum, group) => sum + group.items.length, 0));

  $effect(() => {
    if (!open) return;
    const search = query.trim();
    const organizationId = data.profile.id;
    openWhenReady = false;
    highlighted = undefined;
    hits = [];
    retry = undefined;
    if (results) results.scrollTop = 0;
    loading = search.length >= 2;
    if (search.length < 2) return;
    let active = true;
    async function load() {
      retry = undefined;
      loading = true;
      try {
        const request = searchDirectory({ organizationId, search, limit: resultLimit + 1 });
        if (request.ready || request.error) await request.refresh();
        const next = await request;
        if (!active) return;
        hits = next;
      } catch {
        if (active) retry = load;
      } finally {
        if (active) {
          loading = false;
          // A failed lookup still leaves local navigation available.
          if (openWhenReady) {
            await tick();
            if (active && open && openWhenReady && document.activeElement === input)
              results?.querySelector("a")?.click();
          }
          if (active) openWhenReady = false;
        }
      }
    }
    const timer = setTimeout(load, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  function toggle(visible: boolean) {
    if (!visible) {
      open = false;
      return;
    }
    // Focus during the opening gesture so mobile Safari can show its keyboard.
    flushSync(() => {
      query = "";
      open = true;
    });
    input?.focus({ preventScroll: true });
  }

  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      // Bits UI keeps the element mounted briefly during its exit transition.
      if (
        !open &&
        document.querySelector(
          ':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-state="closed"])'
        )
      )
        return;
      event.preventDefault();
      if (!event.repeat) toggle(!open);
    }
  }

  function move(event: KeyboardEvent) {
    if (!results || !input || event.isComposing) return;
    if (event.target !== input) {
      // Preserve native editing, including dead keys and pasting, when typing
      // directly from a result. Space still activates the retry button.
      const editing =
        event.ctrlKey || event.metaKey
          ? ["a", "v"].includes(event.key.toLowerCase())
          : event.key.length === 1 || event.key === "Dead" || event.key === "Backspace";
      if (editing && !(event.key === " " && event.target instanceof HTMLButtonElement)) {
        input.focus({ preventScroll: true });
        return;
      }
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "Enter" && event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = Array.from(results.querySelectorAll<HTMLElement>("a,button"));
    const selected = highlighted ?? first?.href;
    const index = links.findIndex((link) =>
      event.target === input ? link.getAttribute("href") === selected : link === event.target
    );
    if (event.key === "Enter") {
      if (event.target !== input || event.keyCode === 229) return;
      event.preventDefault();
      // Exact commands work immediately. An ambiguous prefix such as “FA”
      // might still resolve to an exact imported invoice number.
      if (loading && !highlighted && !command && navigator.onLine) openWhenReady = true;
      else (links[index] ?? links[0])?.click();
    } else {
      event.preventDefault();
      openWhenReady = false;
      if (!links.length) return;
      // The first result is already selected before any arrow key is pressed.
      const delta = event.key === "ArrowDown" ? 1 : -1;
      links[(Math.max(0, index) + delta + links.length) % links.length]?.focus();
    }
  }
</script>

<svelte:document onkeydown={shortcut} />
<!-- Shallow history changes keep the app shell mounted. Discard any queued Enter. -->
<svelte:window onpopstate={() => (open = false)} />

<Dialog.Root bind:open={() => open, toggle}>
  <Dialog.Trigger
    aria-label="Hledat v aplikaci"
    aria-keyshortcuts="Control+k Meta+k"
    title={"Hledat v aplikaci (" + modifier + " K)"}
    class={buttonVariants({
      variant: "ghost",
      class:
        "@min-[76rem]/appbar:hover:bg-secondary justify-start gap-2 text-muted-foreground transition-colors max-lg:size-11 @max-[76rem]/appbar:justify-center @max-[76rem]/appbar:px-0 lg:@max-[76rem]/appbar:size-9 @max-[16rem]/appbar:max-w-[46px] @min-[76rem]/appbar:w-66 @min-[76rem]/appbar:bg-muted noscript:hidden",
    })}
  >
    <Search class="size-[18px] max-lg:size-5 @min-[76rem]/appbar:size-4" />
    <span class="hidden flex-1 text-left font-normal @min-[76rem]/appbar:block">
      Hledat v aplikaci
    </span>
    <Kbd aria-hidden="true" class="hidden border bg-background @min-[76rem]/appbar:inline-flex">
      {modifier} K
    </Kbd>
  </Dialog.Trigger>
  <Dialog.Content
    {@attach fitPalette}
    class="top-[calc(var(--offset,0px)+var(--gutter))] max-h-[calc(var(--available,100dvh)-var(--gutter)-0.75rem)] max-w-[calc(100%-1rem)] translate-y-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 shadow-xl [--gutter:max(0.75rem,env(safe-area-inset-top))] sm:max-w-lg md:[--gutter:clamp(0.75rem,calc(var(--available,100dvh)*0.4-12rem),20dvh)]"
    showCloseButton={false}
  >
    <Dialog.Header class="sr-only">
      <Dialog.Title>Hledat v aplikaci</Dialog.Title>
      <Dialog.Description>
        Zadejte název, IČO nebo číslo faktury. Šipkami vyberte výsledek a potvrďte klávesou Enter.
      </Dialog.Description>
    </Dialog.Header>
    <div class="p-2 pb-0">
      <InputGroup.Root
        class="border-input/50 bg-input/25 has-[[data-slot=input-group-control]:focus-visible]:border-input has-[[data-slot=input-group-control]:focus-visible]:ring-ring/10 h-11 rounded-lg shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-2 md:h-10"
      >
        <InputGroup.Input
          bind:ref={input}
          bind:value={query}
          type="search"
          placeholder="Hledat nebo spustit akci…"
          aria-label="Hledat stránku, fakturu, kontakt, položku nebo akci"
          aria-controls="search-results"
          maxlength={200}
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="go"
          class="h-full [&::-webkit-search-cancel-button]:hidden"
          onfocus={() => (highlighted = undefined)}
          onkeydown={move}
        />
        <InputGroup.Addon class="pl-2.5">
          {#if loading}
            <LoaderCircle class="animate-spin motion-reduce:animate-none" />
          {:else}
            <Search />
          {/if}
        </InputGroup.Addon>
        <InputGroup.Addon align="inline-end" class="gap-0">
          {#if query}
            <InputGroup.Button
              size="icon-sm"
              class="max-md:size-11"
              aria-label="Vymazat hledání"
              onclick={() => {
                query = "";
                input?.focus({ preventScroll: true });
              }}
            >
              <X />
            </InputGroup.Button>
          {/if}
          <Dialog.Close
            aria-label="Zavřít"
            aria-keyshortcuts="Escape"
            class={buttonVariants({
              variant: "ghost",
              size: "sm",
              class: "px-1 text-muted-foreground max-md:h-11",
            })}
          >
            <span class="md:hidden">Zavřít</span>
            <Kbd class="hidden border bg-background md:inline-flex">Esc</Kbd>
          </Dialog.Close>
        </InputGroup.Addon>
      </InputGroup.Root>
    </div>
    <nav
      id="search-results"
      bind:this={results}
      aria-label="Výsledky hledání"
      class="max-h-108 min-w-0 scroll-py-1 overflow-y-auto overscroll-contain px-2 md:max-h-116"
    >
      {#each groups as group (group.heading)}
        <section class="border-border/70 py-1 not-first:border-t">
          <h2 class="px-2 py-1.5 text-xs font-medium text-muted-foreground">{group.heading}</h2>
          {#each group.items as item (item.href)}
            {@const active = (highlighted ?? first?.href) === item.href}
            <a
              class="group/result focus-visible:outline-ring data-active:border-input/70 data-active:bg-input/50 flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg border border-transparent px-2 py-1.5 text-sm wrap-anywhere first-of-type:scroll-mt-8 focus-visible:outline-2 focus-visible:-outline-offset-2 md:min-h-8 md:py-1"
              data-active={active ? "" : undefined}
              aria-current={item.href === url.pathname + url.search + url.hash ? "page" : undefined}
              href={item.href}
              data-sveltekit-replacestate={item.inPlace ? "true" : undefined}
              data-sveltekit-reset={item.inPlace ? "false" : undefined}
              onkeydown={move}
              onpointermove={(event) => {
                if (event.pointerType === "mouse" && document.activeElement === input) {
                  highlighted = item.href;
                  openWhenReady = false;
                }
              }}
              onfocus={() => (highlighted = item.href)}
              onclick={(event) => {
                if (!event.ctrlKey && !event.metaKey && !event.shiftKey) open = false;
              }}
            >
              <item.icon
                class="size-4 shrink-0 text-muted-foreground group-data-active/result:text-foreground"
              />
              <span class="grid min-w-0 flex-1">
                <span class="line-clamp-2">{item.label}</span>
                {#if item.detail}
                  <span class="line-clamp-2 text-xs text-muted-foreground">{item.detail}</span>
                {/if}
              </span>
              <CornerDownLeft
                class="invisible hidden size-4 shrink-0 text-muted-foreground group-data-active/result:visible md:block"
              />
            </a>
          {/each}
        </section>
      {/each}
      {#if retry}
        <div class="grid justify-items-center gap-2 p-4 text-center">
          <p role="status" class="text-muted-foreground">Záznamy se nepodařilo načíst.</p>
          <Button
            variant="outline"
            class="max-md:h-11"
            onkeydown={move}
            onclick={() => {
              input?.focus();
              retry?.();
            }}
          >
            Zkusit znovu
          </Button>
        </div>
      {:else if !count}
        <p role="status" class="p-6 text-center text-muted-foreground">
          {loading
            ? "Hledám…"
            : query.trim().length < 2
              ? "Pro hledání v záznamech zadejte alespoň dva znaky."
              : "Nic jsme nenašli. Zkuste kratší název nebo jiné číslo."}
        </p>
      {:else if query.trim()}
        <p role="status" class="sr-only">
          {loading
            ? "Hledám…"
            : "Počet výsledků " + count + ". První výsledek „" + first?.label + "“."}
        </p>
      {/if}
    </nav>
    {#if count}
      <div
        aria-hidden="true"
        class="border-border/70 hidden h-10 items-center gap-4 border-t bg-muted/60 px-4 text-xs font-medium text-muted-foreground md:flex [@media(max-height:26rem)]:hidden"
      >
        <span class="flex items-center gap-1.5">
          <KbdGroup>
            <Kbd class="border bg-background"><ArrowUp /></Kbd>
            <Kbd class="border bg-background"><ArrowDown /></Kbd>
          </KbdGroup>Výběr
        </span>
        <span class="flex items-center gap-1.5">
          <Kbd class="border bg-background"><CornerDownLeft /></Kbd>Otevřít
        </span>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>
