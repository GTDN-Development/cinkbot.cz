<script lang="ts">
  import { onMount, untrack, type Snippet } from "svelte";
  import { goto } from "$app/navigation";
  import { navigating, page } from "$app/state";
  import {
    ChevronLeft,
    ChevronRight,
    FileText,
    LoaderCircle,
    Plus,
    Search,
    SearchX,
  } from "@lucide/svelte";
  import {
    invoiceTagName,
    type InvoiceList as Results,
    type InvoiceListInput,
  } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as Tabs from "@cinkbot/ui/tabs";
  import TabCount from "../components/TabCount.svelte";
  import ListLoading from "../components/ListLoading.svelte";
  import { getInvoiceTags } from "../invoice-tags.remote.ts";
  import { getInvoices } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import InvoiceRows from "./InvoiceRows.svelte";
  import InvoiceQuickActions from "./InvoiceQuickActions.svelte";
  import InvoiceExportDialog from "./InvoiceExportDialog.svelte";

  let {
    profile,
    customer,
    customerActions,
    onrefresh,
  }: {
    profile: WorkspaceData["profile"];
    customer?: { id: string; name: string; archived: boolean };
    customerActions?: Snippet;
    onrefresh?: () => Promise<void>;
  } = $props();
  let quickActions = $state<InvoiceQuickActions>();
  const workspace = getWorkspace();
  const editable = $derived(profile.role !== "accountant");
  const groups = {
    all: "Vše",
    issued: "Vystavené",
    unpaid: "Neuhrazené",
    overdue: "Po splatnosti",
    paid: "Uhrazené",
    draft: "Koncepty",
  } satisfies Record<NonNullable<InvoiceListInput["status"]>, string>;
  type Group = keyof typeof groups;
  const tabs = Object.keys(groups) as Group[];
  const limit = 25;

  const url = $derived(page.shallow?.url ?? page.url);
  const year = $derived(url.searchParams.get("year"));
  const status = $derived(tabs.find((tab) => tab === url.searchParams.get("status")) ?? "all");
  const start = $derived(Number(url.searchParams.get("offset")));
  const offset = $derived(Number.isInteger(start) && start >= 0 && start <= 2147483647 ? start : 0);
  const search = $derived((url.searchParams.get("search") ?? "").slice(0, 200).trim());
  let text = $derived(search);
  const tag = $derived(invoiceTagName.safeParse(url.searchParams.get("tag")).data);
  const labels = $derived(getInvoiceTags({ organizationId: profile.id }));
  const tags = $derived(labels.error ? [] : (labels.current?.tags ?? []));
  const listing = $derived(
    getInvoices({
      organizationId: profile.id,
      customerId: customer?.id,
      status,
      tag,
      search,
      offset,
      limit,
    })
  );
  const result = $derived(listing.error ? undefined : listing.current);
  const loading = $derived(listing.loading || text.trim() !== search);
  const counts = $derived(
    result && {
      all: result.issuedCount + result.draftCount,
      draft: result.draftCount,
      issued: result.issuedCount,
      unpaid: result.unpaidCount,
      overdue: result.overdueCount,
      paid: result.paidCount,
    }
  );

  function href(tab: Group, term: string, start = 0, filter = tag) {
    const params = new URLSearchParams();
    if (customer && year) params.set("year", year);
    if (tab !== "all") params.set("status", tab);
    if (filter) params.set("tag", filter);
    if (term.trim()) params.set("search", term.trim());
    if (start > 0) params.set("offset", String(start));
    return params.size ? url.pathname + "?" + params : url.pathname;
  }

  function show(tab: Group, term: string, start = 0, replace = false, filter = tag) {
    const target = href(tab, term, start, filter);
    if (target !== url.pathname + url.search) {
      void goto(target, { shallow: true, replace, state: page.state });
    }
  }

  $effect(() => {
    const term = text;
    if (term.trim() === search || navigating.to) return;
    const timer = setTimeout(() => show(status, term, 0, true), 230);
    return () => clearTimeout(timer);
  });

  // SvelteKit may retain an older result after a change to an invoice or its payments.
  $effect(() => {
    const request = listing;
    if (untrack(() => request.ready)) untrack(() => refresh());
  });

  async function refreshAfterAction() {
    await Promise.all([listing.refresh(), onrefresh?.()]);
  }

  function refresh() {
    void listing.refresh().catch(() => {
      // The query exposes its error and the list offers an explicit retry.
    });
  }

  onMount(() => {
    // A write can finish while an older list request is still in flight.
    const changed = () => {
      refresh();
      void labels.refresh().catch(() => {});
      onrefresh?.();
    };
    workspace.refresh = changed;
    const resume = () => {
      if (!listing.loading) changed();
      else onrefresh?.();
    };
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      delete workspace.refresh;
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  });

  // A payment or deletion can remove the last invoice from the selected page.
  $effect(() => {
    if (!result || loading || !offset || result.total > offset || navigating.to) return;
    show(status, search, Math.floor(Math.max(0, result.total - 1) / limit) * limit, true);
  });
</script>

{#snippet rows(data: Results)}
  {#if data.items.length}
    {#key url.href}
      <InvoiceRows
        rows={data.items}
        {profile}
        customerName={customer?.name}
        drafts={status === "draft"}
        refreshRows={refreshAfterAction}
        onaction={(action, invoice) => quickActions?.show(action, invoice)}
      />
    {/key}
    <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
      <p class="text-[13px] text-muted-foreground" aria-live="polite">
        {offset + 1}–{offset + data.items.length} z {data.total}
      </p>
      {#if data.total > limit || offset > 0}
        <nav class="flex gap-2" aria-label="Stránky faktur">
          <Button
            size="sm"
            class="aria-disabled:opacity-50 max-md:h-11"
            variant="outline"
            href={href(status, search, offset - limit)}
            disabled={!offset || loading}
          >
            <ChevronLeft />Předchozí
          </Button>
          <Button
            size="sm"
            class="aria-disabled:opacity-50 max-md:h-11"
            variant="outline"
            href={href(status, search, offset + limit)}
            disabled={offset + limit >= data.total || loading}
          >
            Další<ChevronRight />
          </Button>
        </nav>
      {/if}
    </div>
  {:else}
    <Empty.Root class="min-h-72 border">
      <Empty.Header>
        <Empty.Media variant="icon">
          {#if search || tag}<SearchX />{:else}<FileText />{/if}
        </Empty.Media>
        <Empty.Title>
          {#if search || tag}Nic jsme nenašli
          {:else if status === "unpaid"}Žádné neuhrazené faktury
          {:else if status === "overdue"}Žádné faktury po splatnosti
          {:else if status === "paid"}Zatím tu nejsou žádné uhrazené faktury
          {:else if status === "draft"}Zatím tu nejsou žádné koncepty
          {:else if status === "issued"}Zatím tu nejsou žádné vystavené faktury
          {:else}Zatím tu nejsou žádné faktury{/if}
        </Empty.Title>
        {#if search || tag || status === "all" || status === "draft"}
          <Empty.Description class="wrap-anywhere">
            {#if tag}V tomto výběru nejsou žádné faktury se štítkem „{tag}“.
            {:else if search}Zkuste jiný výraz nebo vymažte hledání.
            {:else if customer?.archived}Kontakt je v archivu.
            {:else if !editable}Faktury může vystavovat vlastník nebo fakturant. Vystavené doklady
              můžete zamknout, odemknout nebo doplnit interní poznámkou.
            {:else if status === "draft"}U nové faktury zvolte Uložit koncept. K rozpracované
              faktuře se pak můžete vrátit tady.
            {:else}Začněte novou fakturou. Pokud ještě nemáte všechny údaje, můžete ji uložit jako
              koncept.
            {/if}
          </Empty.Description>
        {/if}
      </Empty.Header>
      {#if tag || search || status !== "all" || offset}
        <Empty.Content>
          <Button
            href={tag ? href(status, search, 0, "") : href(search ? status : "all", "")}
            variant="outline"
            class="max-md:h-11"
          >
            {tag ? "Zrušit filtr štítku" : search ? "Vymazat hledání" : "Všechny faktury"}
          </Button>
        </Empty.Content>
      {/if}
    </Empty.Root>
  {/if}
{/snippet}

{#if customer}
  <header class="mb-3 flex flex-wrap items-center justify-between gap-2">
    <h2 class="text-lg font-semibold tracking-tight">
      Faktury <span class="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">
        · všechny roky
      </span>
    </h2>
    {@render customerActions?.()}
  </header>
{:else}
  <header class="mb-5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
    <div class="contents sm:block sm:min-w-0 sm:flex-1">
      <h1 class="text-2xl font-semibold tracking-tight">Faktury</h1>
      <p class="order-last min-w-0 basis-full wrap-anywhere text-muted-foreground sm:mt-1">
        Doklady profilu {profile.name}
      </p>
    </div>
    {#if status !== "draft"}
      <InvoiceExportDialog {profile} {search} {status} {tag} disabled={loading} />
    {/if}
    {#if editable}
      <Button class="max-md:h-11 max-sm:px-2.5" href={invoiceHref(profile.slug, "nova")}>
        <Plus />Nová faktura
      </Button>
    {/if}
  </header>
{/if}

{#snippet fallback(data: Results | undefined)}
  {#if data}{@render rows(data)}{:else}<p role="alert">
      Faktury se nepodařilo načíst. Obnovte stránku.
    </p>{/if}
{/snippet}

<noscript>
  <div class="mb-3 flex flex-wrap gap-2">
    {#each tabs as tab}
      <Button href={href(tab, search)} variant={tab === status ? "default" : "outline"}>
        {groups[tab]}
      </Button>
    {/each}
  </div>
  <form method="get" class="mb-3 flex gap-2">
    {#if customer && year}<input type="hidden" name="year" value={year} />{/if}
    <input type="hidden" name="status" value={status} />
    {#if tag}<input type="hidden" name="tag" value={tag} />{/if}
    <InputGroup.Root>
      <InputGroup.Input
        type="search"
        name="search"
        maxlength={200}
        aria-label="Hledat fakturu"
        value={search}
      />
      <InputGroup.Addon><Search /></InputGroup.Addon>
    </InputGroup.Root>
    <Button type="submit" variant="outline">Hledat</Button>
  </form>
  {@render fallback(await listing.catch(() => undefined))}
</noscript>

<Tabs.Root
  value={status}
  onValueChange={(tab) => show(tab as Group, text)}
  class="min-w-0 gap-3 noscript:hidden"
>
  <div class="flex min-w-0 flex-wrap items-center justify-between gap-3">
    <Tabs.List
      aria-label="Stav faktur"
      class="min-w-0 max-lg:w-full max-md:grid max-md:h-auto! max-md:grid-cols-2 min-[30rem]:max-md:grid-cols-3"
    >
      {#each tabs as tab}
        <Tabs.Trigger
          value={tab}
          class="min-w-0 max-md:min-h-10 max-sm:gap-1 max-sm:px-1 max-sm:text-[13px] md:flex-auto xl:px-3"
        >
          {groups[tab]}
          <TabCount
            value={counts?.[tab]}
            scope={JSON.stringify([profile.id, customer?.id, tag, search])}
            failed={!!listing.error}
          />
        </Tabs.Trigger>
      {/each}
    </Tabs.List>
    <div
      class="flex min-w-0 flex-1 items-center justify-end gap-2 max-lg:basis-full"
      class:basis-96={!!tag || !!tags.length}
      class:basis-64={!tag && !tags.length}
    >
      {#if tags.length || tag}
        <NativeSelect.Root
          aria-label="Filtrovat podle štítku"
          class="w-36 max-w-[46%] shrink-0 max-md:[&_select]:h-11"
          value={tag ?? ""}
          onchange={(e) => show(status, text, 0, false, e.currentTarget.value)}
        >
          <NativeSelect.Option value="">Všechny štítky</NativeSelect.Option>
          {#if tag && !tags.some(({ name }) => name === tag)}
            <NativeSelect.Option value={tag}>{tag}</NativeSelect.Option>
          {/if}
          {#each tags as item (item.name)}
            <NativeSelect.Option value={item.name}>{item.name}</NativeSelect.Option>
          {/each}
        </NativeSelect.Root>
      {/if}
      <InputGroup.Root class="min-w-0 max-md:h-11 lg:max-w-80">
        <InputGroup.Input
          type="search"
          bind:value={text}
          maxlength={200}
          autocomplete="off"
          placeholder={customer ? "Číslo, položka nebo částka" : "Číslo, odběratel nebo částka"}
          aria-label="Hledat fakturu"
        />
        <InputGroup.Addon>
          {#if loading}<LoaderCircle
              class="animate-spin motion-reduce:animate-none"
            />{:else}<Search />{/if}
        </InputGroup.Addon>
      </InputGroup.Root>
    </div>
  </div>
  {#each tabs as tab}
    <Tabs.Content value={tab} class="min-w-0" aria-busy={loading}>
      {#if status === tab}
        {#if listing.error}
          <div role="alert" class="text-destructive flex flex-wrap items-center gap-2">
            Seznam faktur se nepodařilo načíst.
            <Button
              size="sm"
              class="max-md:h-11"
              variant="outline"
              disabled={listing.loading}
              onclick={refresh}
            >
              {listing.loading ? "Obnovuji…" : "Obnovit seznam"}
            </Button>
          </div>
        {:else if result && (result.items.length || (text.trim() === search && !offset))}
          {@render rows(result)}
        {:else}
          <ListLoading />
        {/if}
      {/if}
    </Tabs.Content>
  {/each}
</Tabs.Root>
<InvoiceQuickActions
  bind:this={quickActions}
  {profile}
  refresh={refreshAfterAction}
  fallback={() =>
    document.querySelector<HTMLElement>('[aria-label="Stav faktur"] [aria-selected="true"]')}
/>
