<script lang="ts">
  import { page as currentPage } from "$app/state";
  import { tick } from "svelte";
  import {
    ArrowRight,
    ContactRound,
    FileText,
    LoaderCircle,
    Tags,
    Search,
    X,
  } from "@lucide/svelte";
  import { searchDirectory } from "../directory.remote.ts";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { Kbd } from "@cinkbot/ui/kbd";
  import { settingsSections } from "../settings/sections.ts";
  import {
    customerHref,
    invoiceHref,
    isSettingsView,
    labels,
    resolveView,
    viewLabel,
    viewHref,
    type View,
  } from "../navigation.ts";

  let {
    profileId,
    slug,
    owner,
    bankMatching,
    view,
  }: { profileId: string; slug: string; owner: boolean; bankMatching: boolean; view: View } =
    $props();

  function recordHref(target: View, id: string) {
    if (target === "customers") return customerHref(slug, id);
    if (target === "invoices") return invoiceHref(slug, id);
    const current = currentPage.shallow?.url ?? currentPage.url;
    const params = new URLSearchParams(target === view ? current.search : "");
    params.set("record", id);
    return viewHref(slug, target) + "?" + params;
  }

  let open = $state(false);
  let query = $state("");
  let results = $state<HTMLElement>();
  let input: HTMLInputElement | null = $state(null);
  let hits = $state.raw<Awaited<ReturnType<typeof searchDirectory>>>([]);
  let loading = $state(false);
  let retry = $state<() => void>();
  const exactNumber = $derived(hits[0]?.number?.toLowerCase() === query.trim().toLowerCase());
  let openWhenReady = false;
  $effect(() => {
    const search = query.trim();
    const organizationId = profileId;
    openWhenReady = false;
    hits = [];
    retry = undefined;
    if (results) results.scrollTop = 0;
    loading = open && search.length >= 2;
    if (!open || search.length < 2) return;
    let active = true;
    async function load() {
      retry = undefined;
      loading = true;
      try {
        const request = searchDirectory({ organizationId, search });
        if (request.ready || request.error) await request.refresh();
        const records = await request;
        if (active) hits = records;
        if (active && openWhenReady) {
          await tick();
          if (active && open && document.activeElement === input)
            results?.querySelector("a")?.click();
        }
      } catch {
        if (active) retry = load;
      } finally {
        if (active) loading = false;
      }
    }
    const timer = setTimeout(load, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  function normalize(value: string) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  }

  const keywords: Partial<Record<View, string>> = $derived({
    invoices: "faktura faktury doklady koncepty štítky",
    customers: "odběratel odběratelé adresář zákazník",
    appearance: "logo razítko podpis QR platba barva faktury šablona faktury",
    defaults: "nastavení faktur",
    team: "uživatelé a oprávnění účetní",
    notifications: "ranní souhrn nepřečtené" + (bankMatching ? " nespárované platby" : ""),
    matching: "párování plateb příchozí platby bankovní platby transakce",
    bank: "bankovní účet" + (bankMatching ? " avíza párování plateb automatické párování" : ""),
    integrations: "propojené aplikace integrace MCP WebMCP OAuth agent",
    account: "můj profil heslo fotka",
  });
  const matches = $derived.by(() => {
    const term = normalize(query);
    return (Object.keys(labels) as View[]).flatMap((page) => {
      if (page === "matching" && !bankMatching) return [];
      if (page === "setup" || resolveView(page, owner) !== page) return [];
      const section = isSettingsView(page) ? "Nastavení" : "";
      const label = viewLabel(page, owner);
      const general = normalize([section, label, keywords[page]].join(" ")).includes(term);
      const target =
        term.length < 2
          ? undefined
          : settingsSections(page).find(({ label, keywords }) =>
              normalize(label + " " + keywords).includes(term)
            );
      return general || target ? [{ page, target }] : [];
    });
  });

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
      if (!event.repeat) open = !open;
    }
  }

  function move(event: KeyboardEvent) {
    if (!results || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const links = Array.from(results.querySelectorAll<HTMLElement>("a,button"));
    if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      // Section names are local. Only a query that could be an invoice
      // number needs to wait for an exact match ahead of a known section.
      if (loading && (!matches[0]?.target || /\d/.test(query))) openWhenReady = true;
      else links[0]?.click();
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
    aria-label="Hledat v aplikaci"
    aria-keyshortcuts="Control+k Meta+k"
    title="Hledat v aplikaci (Ctrl / ⌘ K)"
    class={buttonVariants({
      variant: "outline",
      class:
        "justify-start gap-2 text-muted-foreground transition-colors max-lg:size-11 @max-[76rem]/appbar:justify-center @max-[76rem]/appbar:border-none @max-[76rem]/appbar:px-0 @max-[76rem]/appbar:shadow-none lg:@max-[76rem]/appbar:size-9 @max-[16rem]/appbar:max-w-[46px] @min-[76rem]/appbar:w-66 noscript:hidden",
    })}
  >
    <Search class="max-lg:size-5" />
    <span class="hidden flex-1 text-left font-normal @min-[76rem]/appbar:block">
      Hledat v aplikaci
    </span>
    <Kbd class="hidden @min-[76rem]/appbar:inline-flex">⌘ K</Kbd>
  </Dialog.Trigger>
  <Dialog.Content
    class="h-[min(32rem,85dvh)] grid-rows-[auto_auto_minmax(0,1fr)] gap-4 max-md:top-[min(5dvh,2rem)] max-md:translate-y-0 max-md:gap-3 max-md:p-4"
    showCloseButton={false}
  >
    <Dialog.Header class="pr-10">
      <Dialog.Title>Hledat v aplikaci</Dialog.Title>
      <Dialog.Description class="sr-only">
        Šipkami vyberte výsledek. Klávesou Enter ho otevřete.
      </Dialog.Description>
    </Dialog.Header>
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        bind:ref={input}
        bind:value={query}
        type="search"
        placeholder="Název, IČO, číslo faktury…"
        aria-label="Hledat stránku, fakturu, kontakt nebo položku"
        maxlength={200}
        autocomplete="off"
        onkeydown={move}
      />
      <InputGroup.Addon>
        {#if loading}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{:else}<Search
          />{/if}
      </InputGroup.Addon>
    </InputGroup.Root>
    <nav
      bind:this={results}
      aria-label="Výsledky hledání"
      class="-mx-1 grid min-w-0 auto-rows-max content-start overflow-y-auto overscroll-contain px-1 pb-1"
    >
      {#snippet pages()}
        {#each matches as { page, target }, index (page)}
          <a
            class="focus-visible:bg-secondary aria-[current=page]:text-primary flex min-h-11 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted focus-visible:outline-none aria-[current=page]:font-semibold md:min-h-9"
            aria-current={view === page ? "page" : undefined}
            href={viewHref(slug, page) + (target ? "#" + target.id : "")}
            onkeydown={move}
            onclick={() => (open = false)}
          >
            {#if target}
              <span class="grid min-w-0 py-1">
                <span>{target.label}</span>
                <span class="text-xs text-muted-foreground">{viewLabel(page, owner)}</span>
              </span>
            {:else}
              {viewLabel(page, owner)}
            {/if}
            {#if !exactNumber && index === 0}<ArrowRight
                class="ml-auto size-4 shrink-0 text-muted-foreground"
              />{/if}
          </a>
        {/each}
      {/snippet}
      {#if !exactNumber}{@render pages()}{/if}
      {#each hits as hit, index (hit.view + hit.id)}
        <a
          class="focus-visible:bg-secondary flex min-h-11 min-w-0 items-center gap-2 rounded-md px-3 py-1 text-sm hover:bg-muted focus-visible:outline-none"
          href={recordHref(hit.view, hit.id)}
          onkeydown={move}
          onclick={() => (open = false)}
        >
          {#if hit.view === "invoices"}<FileText
              class="size-4 shrink-0"
            />{:else if hit.view === "customers"}<ContactRound
              class="size-4 shrink-0"
            />{:else}<Tags class="size-4 shrink-0" />{/if}
          <span class="grid min-w-0">
            <span class="truncate">{hit.name}</span>
            <span class="truncate text-xs text-muted-foreground">
              {labels[hit.view]}{hit.detail ? " · " + hit.detail : ""}
            </span>
          </span>
          {#if exactNumber && index === 0}<ArrowRight
              class="ml-auto size-4 shrink-0 text-muted-foreground"
            />{/if}
        </a>
        {#if exactNumber && index === 0}{@render pages()}{/if}
      {/each}
      {#if retry}
        <div class="grid justify-items-center gap-2 p-3 text-center">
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
      {:else if loading || query.trim().length === 1 || (!matches.length && !hits.length)}
        <p role="status" class="p-3 text-center text-muted-foreground">
          {loading
            ? "Hledám…"
            : query.trim().length < 2
              ? "Pro hledání v záznamech zadejte alespoň dva znaky."
              : "Nic jsme nenašli. Zkuste kratší název nebo jiné číslo."}
        </p>
      {:else if query.trim()}
        <p role="status" class="sr-only">Počet výsledků {matches.length + hits.length}</p>
      {/if}
    </nav>
    <Dialog.Close
      aria-label="Zavřít"
      class={buttonVariants({
        variant: "ghost",
        size: "icon-sm",
        class: "absolute top-4 right-4 max-md:top-1.5 max-md:right-1.5 max-md:size-11",
      })}
    >
      <X />
    </Dialog.Close>
  </Dialog.Content>
</Dialog.Root>
