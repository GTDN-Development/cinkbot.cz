<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { on } from "svelte/events";
  import { navigating, page } from "$app/state";
  import { goto } from "$app/navigation";
  import {
    Archive,
    ContactRound,
    LoaderCircle,
    Plus,
    Search,
    SearchX,
    Tags,
    X,
  } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import ExportMenu from "./ExportMenu.svelte";
  import * as Sheet from "@cinkbot/ui/sheet";
  import * as Empty from "@cinkbot/ui/empty";
  import * as Tabs from "@cinkbot/ui/tabs";
  import TabCount from "../components/TabCount.svelte";
  import ListLoading from "../components/ListLoading.svelte";
  import ListPagination from "../components/ListPagination.svelte";
  import { rememberPageSize } from "../page-size.ts";
  import { today } from "../invoices/format.ts";
  import { getInvoices } from "../invoices.remote.ts";
  import { billingChanged } from "./changes.ts";
  import { onResume, refreshOnReuse } from "../refresh.svelte.ts";
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import {
    findCatalogItems,
    findCustomers,
    getCustomerRankings,
    archiveCatalogItem,
    archiveCustomer,
    openCatalogItem,
  } from "../directory.remote.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import { customerHref, labels } from "../navigation.ts";
  import { directoryHref, directoryFilters, type DirectoryFilters } from "./filters.ts";
  import DirectoryDetails from "./DirectoryDetails.svelte";
  import DirectoryFallback from "./DirectoryFallback.svelte";
  import DirectoryList from "./DirectoryList.svelte";
  import { reportPreferences } from "../dashboard/preferences.svelte.ts";
  import { linkPeriod } from "../dashboard/report.ts";
  import ReportToggle from "../dashboard/ReportToggle.svelte";
  import CustomerRankings from "./CustomerRankings.svelte";

  type Row = Customer | CatalogItem;
  let { view, profile }: { view: "customers" | "catalog"; profile: WorkspaceData["profile"] } =
    $props();
  const workspace = getWorkspace();
  const report = reportPreferences();
  const organizationId = $derived(profile.id);
  const editable = $derived(profile.role !== "accountant");
  const customers = $derived(view === "customers");
  const createLabel = $derived(customers ? "Nový kontakt" : "Přidat položku");
  const resize = rememberPageSize();
  // SvelteKit keeps page.url at the loaded route during shallow history changes.
  const url = $derived(page.shallow?.url ?? page.url);
  const { term, search, archived, offset, limit } = $derived(directoryFilters(url.searchParams));
  let text = $derived(term);
  const tab = $derived(archived ? "archived" : "active");
  let pending = $state(false);
  let problem = $state("");
  let notice = $state.raw<{
    row: Row;
    change: "archived" | "restored" | "saved";
    billingChanged?: boolean;
  } | null>(null);
  const updatedInvoices = $derived(
    notice?.billingChanged && editable && customers
      ? getInvoices({ organizationId, customerId: notice.row.id, status: "issued", limit: 1 })
      : undefined
  );
  let selected = $state.raw<Row | null | undefined>();
  let heading: HTMLElement;
  let returnTo: HTMLElement | null = null;
  const filters = $derived({ organizationId, search, archived });
  const params = $derived({ ...filters, offset, limit });
  const listing = $derived(customers ? findCustomers(params) : findCatalogItems(params));
  let chartsFor = $state.raw<typeof filters>();
  let chartsSection = $state<HTMLDivElement>();
  const rankings = $derived(
    !report.hidden && chartsFor === filters
      ? getCustomerRankings({ ...filters, period: report.period })
      : undefined
  );
  // Render the first page with the document. On the client, keep the query
  // reactive and leave search, filters and retry available during requests.
  const serverPage = $derived(
    typeof window === "undefined" ? await listing.catch(() => undefined) : undefined
  );
  const result = $derived(listing.error ? undefined : (serverPage ?? listing.current));
  const searching = $derived(!serverPage && (search !== text.trim() || listing.loading));

  let cancelLink = $state<(() => void) | undefined>();

  // Only rank a directory once the user approaches its charts. Pagination doesn't change the set.
  function loadCharts(node: HTMLElement) {
    const current = filters;
    if (!("IntersectionObserver" in window)) {
      chartsFor = current;
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) chartsFor = current;
      },
      { rootMargin: "320px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }

  async function toggleCharts() {
    report.toggle();
    chartsFor = report.hidden ? undefined : filters;
    if (report.hidden) return;
    await tick();
    // At the end of a long list the first chart would otherwise open below the fold.
    if (chartsSection && chartsSection.getBoundingClientRect().bottom > window.innerHeight)
      chartsSection.scrollIntoView({ block: "start" });
  }

  function showList(changes: Partial<DirectoryFilters>, replace = false) {
    cancelLink?.();
    let href = directoryHref(url.pathname, { search, archived, offset, limit, ...changes });
    if (customers && linkPeriod(url.searchParams.get("period")))
      href += (href.includes("?") ? "&" : "?") + "period=" + report.period;
    if (href === url.pathname + url.search) return;
    return goto(href, { shallow: true, replace, state: page.state });
  }

  // Consume quick actions once. Reloading the directory shouldn't reopen an editor.
  $effect(() => {
    const id = url.searchParams.get("record");
    if (!id && url.searchParams.get("create") === "1") {
      untrack(() => {
        if (editable) open(null, heading);
        void showList({}, true);
      });
      return;
    }
    if (customers || !id) return;
    let active = true;
    cancelLink = () => {
      active = false;
      cancelLink = undefined;
    };
    const request = openCatalogItem({ organizationId, id });
    async function showRecord() {
      try {
        if (request.ready || request.error) await request.refresh();
        const row = await request;
        if (active) {
          if (row.archived !== archived) void showList({ archived: row.archived, offset: 0 }, true);
          open(row, heading);
        }
      } catch {
        if (active) problem = "Položku nelze otevřít. Zkontrolujte vybraný profil.";
      } finally {
        if (active) void showList({}, true);
      }
    }
    untrack(() => void showRecord());
    return () => {
      active = false;
      cancelLink = undefined;
    };
  });

  refreshOnReuse(() => listing, workspace.listPreloaded);
  refreshOnReuse(() => rankings, false);

  // Another tab, a colleague or an integration may have changed the list. An
  // open editor retains its original copy and version until the user closes it.
  onResume(
    () => {
      if (!pending && !searching) void refresh();
    },
    untrack(() => customers) ? today : undefined
  );
  onMount(() => {
    workspace.refresh = refresh;
    return () => {
      if (workspace.refresh === refresh) delete workspace.refresh;
    };
  });

  $effect(() => {
    // Concurrent archiving can remove several pages, including the one being viewed.
    if (!result || searching || !offset || result.total > offset || selected !== undefined) return;
    if (navigating.to || cancelLink) return;
    const last = Math.floor(Math.max(0, result.total - 1) / limit) * limit;
    untrack(() => void showList({ offset: last }, true));
  });

  $effect(() => {
    const next = text;
    // Drop a queued search as soon as the user starts leaving this list.
    if (next.trim() === search || selected !== undefined || navigating.to) return;
    const timer = setTimeout(() => {
      void showList({ search: next, offset: 0 }, true);
      notice = null;
    }, 230);
    return () => clearTimeout(timer);
  });

  function selectTab(value: string) {
    void showList({ archived: value === "archived", search: text, offset: 0 });
    notice = null;
    problem = "";
  }

  function open(row: Row | null, trigger?: HTMLElement) {
    if (cancelLink) void showList({}, true);
    notice = null;
    problem = "";
    // The edit menu item disappears when selected. Restore focus to its trigger.
    returnTo =
      trigger ??
      document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]');
    selected = row;
  }

  function close() {
    selected = undefined;
    (returnTo?.isConnected ? returnTo : heading).focus({ preventScroll: true });
    returnTo = null;
  }

  // Neither a slow catalog lookup nor a lazy editor may take focus back
  // after the user moves to another control or reopens the command palette.
  function dismissPendingEditor(node: HTMLElement) {
    function dismiss(restore = false) {
      if (cancelLink) void showList({}, true);
      else if (restore) close();
      else selected = undefined;
    }
    const key = on(document, "keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) dismiss(true);
      if (
        event.key === "Tab" ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")
      )
        dismiss();
    });
    const outside = on(document, "pointerdown", (event) => {
      if (!event.composedPath().includes(node)) dismiss();
    });
    const history = on(window, "popstate", () => {
      cancelLink?.();
      selected = undefined;
    });
    return () => {
      key();
      outside();
      history();
    };
  }

  async function refresh() {
    // Chart refreshes must not block editing or paging through the directory.
    void rankings?.refresh().catch(() => undefined);
    await listing.refresh().catch(() => undefined);
  }

  async function saved(row: Row) {
    const changed = selected && "ico" in selected && "ico" in row && billingChanged(selected, row);
    close();
    notice = { row, change: "saved", billingChanged: !!changed };
    await refresh();
  }

  async function archive(row: Row, undo = false) {
    if (cancelLink) void showList({}, true);
    if (pending) return;
    pending = true;
    notice = null;
    problem = "";
    const input = { organizationId, id: row.id, version: row.version, archived: !row.archived };
    try {
      const result = await (customers ? archiveCustomer(input) : archiveCatalogItem(input));
      if (result.ok)
        notice = {
          row: result.record,
          change: undo ? "saved" : row.archived ? "restored" : "archived",
        };
      else
        problem =
          result.reason === "conflict"
            ? "Záznam se mezitím změnil. Zkontrolujte aktuální údaje."
            : "Záznam se nepodařilo upravit. Zkontrolujte přístup k profilu.";
      await refresh();
    } catch {
      problem = "Výsledek změny se nepodařilo ověřit. Obnovte seznam.";
    } finally {
      pending = false;
    }
  }

  async function navigatePage(offset: number) {
    notice = null;
    await showList({ offset });
    await tick();
    heading.focus();
    heading.scrollIntoView({ block: "start" });
  }
</script>

<header class="mb-4 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-2 sm:mb-5">
  <h1
    class="scroll-mt-24 text-2xl font-semibold tracking-tight focus:outline-none max-[23rem]:text-xl"
    tabindex="-1"
    bind:this={heading}
  >
    {labels[view]}
  </h1>
  <div class="ml-auto flex gap-2 noscript:hidden">
    <ExportMenu
      {view}
      {organizationId}
      {archived}
      {search}
      {searching}
      total={result?.total ?? 0}
      bind:problem
    />
    {#if editable}
      <Button
        class="max-md:h-11 max-sm:px-2.5 max-[23rem]:px-2"
        aria-haspopup="dialog"
        onclick={(event) => open(null, event.currentTarget)}
      >
        <Plus />{createLabel}
      </Button>
    {/if}
  </div>
</header>

<noscript>
  <DirectoryFallback {params} {result} />
</noscript>

<Tabs.Root value={tab} onValueChange={selectTab} class="min-w-0 gap-3 noscript:hidden">
  <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
    <Tabs.List
      aria-label={customers ? "Stav kontaktů" : "Stav položek"}
      class="max-md:h-11 max-sm:w-full"
    >
      <Tabs.Trigger value="active" class="px-3">
        Aktivní <TabCount
          value={result?.activeCount}
          scope={organizationId + ":" + view}
          failed={!!listing.error}
        />
      </Tabs.Trigger>
      <Tabs.Trigger value="archived" class="px-3">
        Archiv <TabCount
          value={result?.archivedCount}
          scope={organizationId + ":" + view}
          failed={!!listing.error}
        />
      </Tabs.Trigger>
    </Tabs.List>
    <InputGroup.Root class="max-md:h-11 sm:w-80">
      <InputGroup.Input
        type="search"
        bind:value={text}
        oninput={(event) => {
          if (cancelLink) void showList({ search: event.currentTarget.value, offset: 0 }, true);
        }}
        maxlength={200}
        autocomplete="off"
        placeholder={customers ? "Název, IČO nebo e-mail" : "Hledat položku"}
        aria-label={customers ? "Hledat kontakt" : "Hledat položku"}
      />
      <InputGroup.Addon>
        {#if searching}<LoaderCircle
            class="animate-spin motion-reduce:animate-none"
          />{:else}<Search />{/if}
      </InputGroup.Addon>
    </InputGroup.Root>
  </div>
  {#if cancelLink}
    <p
      role="status"
      class="flex items-center gap-2 text-sm text-muted-foreground"
      {@attach dismissPendingEditor}
    >
      <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />Načítám položku…
      <Button variant="link" size="sm" class="max-md:h-11" onclick={() => showList({}, true)}>
        Zrušit
      </Button>
    </p>
  {/if}
  {#if problem || listing.error}
    <div role="alert" class="text-destructive flex flex-wrap items-center gap-2">
      {problem || "Seznam se nepodařilo načíst."}
      <Button
        size="sm"
        variant="outline"
        class="max-md:h-11"
        disabled={listing.loading}
        onclick={() => {
          problem = "";
          void refresh();
        }}
      >
        {listing.loading ? "Obnovuji…" : "Obnovit seznam"}
      </Button>
    </div>
  {/if}
  {#if notice && !problem && !listing.error}
    {@const record = notice.row}
    {@const changedStatus = notice.change !== "saved"}
    {@const offerUpdate = !!updatedInvoices?.current?.issuedCount}
    {@const outside = !searching && !result?.items.some((item) => item.id === record.id)}
    <div
      role="status"
      class={changedStatus || outside || offerUpdate
        ? "flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1.5"
        : "sr-only"}
    >
      <span class="min-w-0 flex-1 basis-36 wrap-anywhere">
        <strong class="font-medium">{record.name}</strong> · {notice.change === "archived"
          ? "Přesunuto do archivu"
          : notice.change === "restored"
            ? "Obnoveno"
            : "Uloženo"}
      </span>
      {#if changedStatus}
        <Button
          size="sm"
          variant="outline"
          class="max-md:h-11"
          disabled={pending}
          onclick={() => archive(record, true)}
        >
          Vrátit zpět
        </Button>
      {:else if offerUpdate}
        <Button
          size="sm"
          variant="outline"
          class="max-md:h-11"
          href={customerHref(profile.slug, record.id) + "#aktualizovat-faktury"}
        >
          Aktualizovat faktury
        </Button>
      {:else if outside && customers}
        <Button
          size="sm"
          variant="outline"
          class="max-md:h-11"
          href={customerHref(profile.slug, record.id)}
        >
          Zobrazit
        </Button>
      {:else if outside}
        <Button
          size="sm"
          variant="outline"
          class="max-md:h-11"
          onclick={(event) => open(record, event.currentTarget)}
        >
          Zobrazit
        </Button>
      {/if}
    </div>
  {/if}
  {#each ["active", "archived"] as group}
    <Tabs.Content
      value={group}
      tabindex={result?.items.length ? -1 : 0}
      class="focus-visible:ring-ring/50 min-w-0 rounded-xl focus-visible:ring-[3px]"
      aria-busy={searching}
    >
      {#if group === tab}
        {#if result?.items.length}
          <DirectoryList
            rows={result.items}
            slug={profile.slug}
            {customers}
            {editable}
            {pending}
            {open}
            {archive}
          />
          <ListPagination
            label={customers ? "Stránky kontaktů" : "Stránky ceníku"}
            {offset}
            {limit}
            total={result.total}
            busy={searching}
            onpage={navigatePage}
            onresize={resize}
          />
        {:else if result && text.trim() === search && (!offset || result.total > offset)}
          <Empty.Root class="min-h-48 border max-sm:gap-3 max-sm:px-5 max-sm:py-7 sm:min-h-64">
            <Empty.Header>
              <Empty.Media variant="icon">
                {#if search}<SearchX />{:else if archived}<Archive
                  />{:else if customers}<ContactRound />{:else}<Tags />{/if}
              </Empty.Media>
              <Empty.Title>
                {search
                  ? "Nic jsme nenašli"
                  : archived
                    ? "Archiv je prázdný"
                    : customers
                      ? "Zatím tu nejsou žádné kontakty"
                      : "Ceník je zatím prázdný"}
              </Empty.Title>
              <Empty.Description>
                {#if search}Zkuste jiný výraz nebo vymažte hledání.
                {:else if archived && editable}Archivované {customers ? "kontakty" : "položky"} můžete
                  kdykoli obnovit.
                {:else if !editable}Záznamy může přidávat a obnovovat vlastník nebo fakturant.
                {:else if customers}Kontakt přidejte ručně nebo podle IČO z ARESu.
                {:else}Uložte si služby a zboží, které fakturujete opakovaně.
                {/if}
              </Empty.Description>
            </Empty.Header>
            {#if search}<Empty.Content>
                <Button
                  variant="outline"
                  class="max-md:h-11"
                  onclick={() => {
                    text = "";
                    void showList({ search: "", offset: 0 }, true);
                  }}
                >
                  Vymazat hledání
                </Button>
              </Empty.Content>{/if}
          </Empty.Root>
        {:else if !listing.error}
          <ListLoading />
        {/if}
      {/if}
    </Tabs.Content>
  {/each}
</Tabs.Root>

{#if customers && result?.items.length && text.trim() === search}
  <div
    bind:this={chartsSection}
    class="mt-4 scroll-mt-[calc(var(--header-height)+1rem)] noscript:hidden"
  >
    <ReportToggle charts hidden={report.hidden} onclick={toggleCharts} />
    <div id="customer-rankings" hidden={report.hidden}>
      {#if !report.hidden}
        {#if !rankings}
          <div {@attach loadCharts}></div>
        {:else if rankings.error}
          <div role="alert" class="mt-6 flex flex-wrap items-center gap-2 text-muted-foreground">
            Grafy kontaktů se nepodařilo načíst.
            <Button
              variant="outline"
              size="sm"
              class="max-md:h-11"
              disabled={rankings.loading}
              onclick={() => rankings?.refresh().catch(() => undefined)}
            >
              Obnovit grafy
            </Button>
          </div>
        {:else}
          <CustomerRankings
            data={rankings.current}
            slug={profile.slug}
            period={report.period}
            onchange={report.select}
          />
        {/if}
      {/if}
    </div>
  </div>
{/if}

{#snippet editorStatus(failed = false)}
  <div
    {@attach dismissPendingEditor}
    class="bg-popover text-popover-foreground fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex w-fit max-w-full items-center gap-2 rounded-xl border py-1 pr-1 pl-4 text-sm shadow-md transition-opacity delay-150 duration-100 starting:opacity-0"
  >
    <span role="status" class="flex items-center gap-2">
      {#if failed}
        Formulář se nepodařilo načíst. Obnovte stránku.
      {:else}
        <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Načítám formulář…
      {/if}
    </span>
    <Button size="icon" variant="ghost" class="max-md:size-11" aria-label="Zavřít" onclick={close}>
      <X />
    </Button>
  </div>
{/snippet}

{#if selected !== undefined}
  {#if !editable && selected}
    <Sheet.Root
      open
      onOpenChangeComplete={(visible) => {
        if (!visible) close();
      }}
    >
      <Sheet.Content
        side="right"
        showCloseButton={false}
        class="gap-0 overflow-y-auto overscroll-contain wrap-anywhere data-[side=right]:h-dvh data-[side=right]:w-full data-[side=right]:sm:max-w-[30rem]"
      >
        <Sheet.Header class="pr-14 sm:p-6 sm:pr-14">
          <Sheet.Title class="text-lg font-semibold">{selected.name}</Sheet.Title>
          <Sheet.Description>
            Údaje položky · {profile.name} · Jen pro čtení
          </Sheet.Description>
        </Sheet.Header>
        <div class="px-4 pb-4 sm:px-6 sm:pb-6">
          <DirectoryDetails row={selected} />
        </div>
        <Sheet.Close
          aria-label="Zavřít"
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            class: "absolute top-3 right-3 max-md:size-11",
          })}
        >
          <X />
        </Sheet.Close>
      </Sheet.Content>
    </Sheet.Root>
  {:else if customers}
    {#await import("./CustomerEditor.svelte")}
      {@render editorStatus()}
    {:then { default: CustomerEditor }}
      <CustomerEditor
        {organizationId}
        record={selected && "ico" in selected ? selected : null}
        onsaved={saved}
        onclose={close}
        onrefresh={refresh}
      />
    {:catch}
      {@render editorStatus(true)}
    {/await}
  {:else}
    {#await import("./CatalogEditor.svelte")}
      {@render editorStatus()}
    {:then { default: CatalogEditor }}
      <CatalogEditor
        {organizationId}
        record={selected && "unit" in selected ? selected : null}
        onsaved={saved}
        onclose={close}
        onrefresh={refresh}
      />
    {:catch}
      {@render editorStatus(true)}
    {/await}
  {/if}
{/if}
