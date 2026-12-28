<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { goto, onNavigate } from "$app/navigation";
  import { navigating, page } from "$app/state";
  import { ChevronDown, FileText, LoaderCircle, Plus, Search, SearchX, X } from "@lucide/svelte";
  import { invoiceTagKey, type InvoiceTag } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import ListLoading from "../components/ListLoading.svelte";
  import ListPagination from "../components/ListPagination.svelte";
  import { rememberPageSize } from "../page-size.ts";
  import { today } from "../invoices/format.ts";
  import { onResume, refreshOnReuse } from "../refresh.svelte.ts";
  import { addPagination, defaultPageSize } from "../pagination.ts";
  import InvoiceSummary from "./InvoiceSummary.svelte";
  import { getInvoiceTags } from "../invoice-tags.remote.ts";
  import ReportToggle from "../dashboard/ReportToggle.svelte";
  import { reportPreferences } from "../dashboard/preferences.svelte.ts";
  import { linkPeriod } from "../dashboard/report.ts";
  import { getInvoices, getInvoiceActivity } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import { trackInvoiceReturn } from "./list-context.ts";
  import type { InvoiceRowList as Results } from "./list-rows.ts";
  import InvoiceColumns, { defaultColumns } from "./InvoiceColumns.svelte";
  import { addOrder, sortColumns, columnLabels, type InvoiceOrder } from "./invoice-sorting.ts";
  import { groups, tabs, invoiceFilters, type Group } from "./list-filters.ts";
  import InvoiceSortMenu from "./InvoiceSortMenu.svelte";
  import InvoiceRows from "./InvoiceRows.svelte";
  import InvoiceTagPicker from "./InvoiceTagPicker.svelte";
  import InvoiceBatchDialog from "./InvoiceBatchDialog.svelte";
  import type { ManageKind } from "./InvoiceManagementMenu.svelte";
  import { assignTag } from "./tag-actions.ts";
  import InvoiceNumberDialog from "./InvoiceNumberDialog.svelte";
  import InvoiceQuickActions from "./InvoiceQuickActions.svelte";
  import InvoiceExportDialog from "./InvoiceExportDialog.svelte";

  let {
    profile,
    userId,
    customer,
    customerActions,
    onrefresh,
  }: {
    profile: WorkspaceData["profile"];
    userId: string;
    customer?: { id: string; name: string; archived: boolean };
    customerActions?: Snippet;
    onrefresh?: () => Promise<void>;
  } = $props();
  let quickActions = $state<InvoiceQuickActions>();
  let columns = $state.raw(defaultColumns);
  let statusSelect = $state<HTMLButtonElement | null>(null);
  const workspace = getWorkspace();
  const report = reportPreferences();
  let cards = $state<InvoiceSummary>();
  const editable = $derived(profile.role !== "accountant");
  const resize = rememberPageSize(() => (customer ? "faktury" : ""));

  const url = $derived(page.shallow?.url ?? page.url);
  const year = $derived(url.searchParams.get("year"));
  const { status, sortFields, order, defaultOrder, sort, direction, tag, search, offset, limit } =
    $derived(invoiceFilters(url.searchParams, !!customer));
  let text = $derived(search);
  // Refreshing a contact or its billing year does not change the invoice query.
  const organizationId = $derived(profile.id);
  const customerId = $derived(customer?.id);
  const filters = $derived({ organizationId, status, search, tag, period: report.period });
  const activity = $derived(
    !customer && status !== "draft" && !report.hidden ? getInvoiceActivity(filters) : undefined
  );
  const labels = $derived(getInvoiceTags({ organizationId }));
  const listing = $derived(
    getInvoices({
      organizationId,
      customerId,
      status,
      sort,
      direction,
      tag,
      search,
      offset,
      limit,
    })
  );
  // Render the first page with the document. On the client, keep the query
  // reactive and leave search, filters and retry available during requests.
  const serverPage = $derived(
    typeof window === "undefined"
      ? await Promise.all([
          listing.catch(() => undefined),
          labels.catch(() => undefined),
          activity?.catch(() => undefined),
        ])
      : undefined
  );
  const result = $derived(listing.error ? undefined : serverPage ? serverPage[0] : listing.current);
  const tags = $derived(labels.error ? [] : (serverPage?.[1]?.tags ?? labels.current?.tags ?? []));
  const activeTag = $derived(
    tag ? (tags.find(({ name }) => invoiceTagKey(name) === invoiceTagKey(tag))?.name ?? tag) : ""
  );
  const hasTags = $derived(!!tag || !!tags.length);
  const showTagFilter = $derived(editable || hasTags);
  const tagColumn = $derived(
    hasTags || !!result?.items.some((row) => row.tags.length) || order?.sort === "tags"
  );
  const hiddenOrder = $derived(
    order &&
      order.sort !== "description" &&
      order.sort !== "number" &&
      order.sort !== "customer" &&
      !columns[order.sort]
  );
  const loading = $derived(!serverPage && (listing.loading || text.trim() !== search));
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
  // Changing status or page reuses these totals. A different search or
  // tag has a different scope and must never display previous counts.
  const scope = $derived(JSON.stringify([profile.id, customer?.id, tag, search]));
  let previous = $state.raw<{
    scope: string;
    status: Group;
    counts: Record<Group, number>;
    summary: Results["issuedSummary"];
  }>();
  $effect(() => {
    if (listing.error) previous = undefined;
    else if (counts && result) previous = { scope, status, counts, summary: result.issuedSummary };
  });
  const totals = $derived(counts ?? (previous?.scope === scope ? previous.counts : undefined));

  // Pagination and sorting do not change the aggregate. Never carry amounts
  // over to another customer, filter or status.
  const summary = $derived(
    result?.issuedSummary ??
      (!listing.error && previous?.scope === scope && previous.status === status
        ? previous.summary
        : undefined)
  );

  function href(tab: Group, term: string, start = 0, filter = tag, by: InvoiceOrder = order) {
    const params = new URLSearchParams();
    if (customer && year) params.set("year", year);
    if (!customer && linkPeriod(url.searchParams.get("period")))
      params.set("period", report.period);
    if (tab !== "all") params.set("status", tab);
    if (filter) params.set("tag", filter);
    if (term.trim()) params.set("search", term.trim());
    if (by && sortColumns(tab === "draft", !!customer).includes(by.sort)) addOrder(params, by);
    addPagination(params, start, limit);
    return params.size ? url.pathname + "?" + params : url.pathname;
  }

  function sortHref(by: InvoiceOrder) {
    return href(status, text, 0, tag, by);
  }

  trackInvoiceReturn(() => ({
    list: href(status, search, offset) + (customer ? "#faktury" : ""),
    customer: !!customer,
  }));

  // Keep the dialog's original targets and edits even if the last visible row
  // disappears during a refresh. Checkboxes still apply only to this page.
  type Management = {
    kind: ManageKind;
    targets: Results["items"];
    trigger: HTMLElement | null;
  };
  let management = $state.raw<Management>();
  let checked = $state.raw<string[]>([]);
  let assigning = $state(false);
  let tagProblem = $state("");
  const tagging = $derived(management?.kind === "tags" || management?.kind === "new-tag");
  const currentTargets = $derived(
    tagging && management
      ? (result?.items.filter((row) =>
          management?.targets.some((target) => target.id === row.id)
        ) ?? [])
      : []
  );
  // Tag checkboxes write immediately. Never let a picker keep editing a
  // hidden selection after a history change, a new filter or a live update.
  $effect(() => {
    if (tagging && management && currentTargets.length !== management.targets.length)
      void closeManagement();
  });
  // An external edit can move a checked invoice off this page and back again
  // without changing the URL. It must come back unchecked.
  $effect(() => {
    if (!result || listing.loading || !checked.length) return;
    const visible = new Set(
      result.items.filter((row) => editable || row.status === "issued").map((row) => row.id)
    );
    const remaining = checked.filter((id) => visible.has(id));
    if (remaining.length !== checked.length) checked = remaining;
  });
  // The report range never changes row membership or an in-progress selection.
  const listPage = $derived(JSON.stringify([scope, status, offset, limit, sort, direction]));
  // Shallow history traversals can update the URL without calling onNavigate.
  $effect(() => {
    void listPage;
    untrack(() => {
      if (tagging) void closeManagement();
    });
    checked = [];
    tagProblem = "";
  });
  onNavigate(({ to }) => {
    if (to?.url.pathname !== url.pathname) management = undefined;
  });

  function manage(kind: Management["kind"], targets: Results["items"], trigger?: HTMLElement) {
    if (management?.trigger === trigger && trigger) {
      management = undefined;
      return;
    }
    management = {
      kind,
      targets,
      trigger:
        trigger ??
        document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]'),
    };
  }

  function focusTarget() {
    return statusSelect;
  }

  async function closeManagement(restore = true) {
    const trigger = management?.trigger;
    management = undefined;
    await tick();
    if (!restore) return;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else focusTarget()?.focus();
  }

  async function refreshTags(previous?: InvoiceTag, next?: InvoiceTag) {
    if (
      tag &&
      previous &&
      invoiceTagKey(previous.name) === invoiceTagKey(tag) &&
      tag !== next?.name
    ) {
      show(status, text, 0, true, next?.name ?? "");
      return;
    }
    await refreshAfterAction();
  }

  async function assign(targets: Results["items"], label: InvoiceTag, add: boolean) {
    if (assigning) return;
    assigning = true;
    tagProblem = "";
    let saved = false;
    try {
      tagProblem = await assignTag(profile.id, targets, label, add ? "add" : "remove");
      if (tagProblem) return;
      saved = true;
      await Promise.all([labels.refresh(), refreshAfterAction()]);
    } catch {
      tagProblem = saved
        ? "Štítky jsou uložené. Pro aktuální výpis obnovte stránku."
        : "Uložení se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      assigning = false;
    }
  }

  function refreshSelection() {
    checked = checked.filter((id) => !management?.targets.some((row) => row.id === id));
    return refreshAfterAction();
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

  refreshOnReuse(() => listing, workspace.listPreloaded);
  refreshOnReuse(() => labels, workspace.listPreloaded);
  refreshOnReuse(() => activity);
  function refreshActivity() {
    void activity?.refresh().catch(() => undefined);
    void cards?.refreshRows();
  }

  async function refreshAfterAction() {
    refreshActivity();
    await Promise.all([listing.refresh(), onrefresh?.()]);
  }

  function refresh() {
    refreshActivity();
    void listing.refresh().catch(() => {
      // The query exposes its error and the list offers an explicit retry.
    });
  }

  onResume(() => {
    if (!loading) refresh();
    if (!labels.loading) void labels.refresh().catch(() => {});
    if (!navigating.to) void onrefresh?.();
  }, today);
  onMount(() => {
    // A write can finish while an older list request is still in flight.
    const changed = () => {
      refresh();
      void labels.refresh().catch(() => {});
      onrefresh?.();
    };
    workspace.refresh = changed;
    return () => {
      if (workspace.refresh === changed) delete workspace.refresh;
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
    <InvoiceRows
      rows={data.items}
      {profile}
      {columns}
      hasTags={tagColumn}
      {order}
      {defaultOrder}
      {sortHref}
      customerName={customer?.name}
      drafts={status === "draft"}
      bind:checked
      management={{ tags, busy: assigning, open: manage, assign }}
      onaction={(action, invoice) => quickActions?.show(action, invoice)}
    />
    <ListPagination
      label="Stránky faktur"
      {offset}
      {limit}
      total={data.total}
      busy={loading}
      href={(start) => href(status, search, start) + (customer ? "#faktury" : "")}
      onresize={resize}
    />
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
  <header
    class="mb-4 flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 sm:mb-5 sm:gap-x-2"
  >
    <div class="contents sm:block sm:min-w-0 sm:flex-1">
      <h1 class="text-2xl font-semibold tracking-tight max-[23rem]:text-xl">Faktury</h1>
      <div
        class="order-last flex min-w-0 basis-full flex-wrap items-center gap-x-3 text-muted-foreground max-sm:justify-between"
      >
        <span class="min-w-0 wrap-anywhere">Doklady profilu {profile.name}</span>
        {#if status !== "draft"}<ReportToggle hidden={report.hidden} onclick={report.toggle} />{/if}
      </div>
    </div>
    <div class="ml-auto flex items-center gap-2">
      {#if status !== "draft"}
        <InvoiceExportDialog {profile} {search} {status} {tag} disabled={loading} />
      {/if}
      {#if editable}
        <Button
          class="max-md:h-11 max-sm:px-2.5 max-[23rem]:px-2"
          href={invoiceHref(profile.slug, "nova")}
        >
          <Plus />Nová faktura
        </Button>
      {/if}
    </div>
  </header>
{/if}

{#if !customer && status !== "draft"}
  <div id="invoice-summary" hidden={report.hidden} class="mb-4 sm:mb-5">
    {#if activity && !listing.error}
      {#if tag || search || status !== "all"}
        <div class="mb-2 flex flex-wrap items-center gap-x-3 text-[13px] text-muted-foreground">
          Souhrn podle filtrů seznamu
          <Button
            variant="link"
            size="sm"
            class="h-auto p-0 max-md:min-h-11"
            href={href("all", "", 0, "")}
          >
            Zrušit filtry
          </Button>
        </div>
      {/if}
      {#if activity.error}
        <div role="alert" class="flex flex-wrap items-center gap-2">
          Souhrn se nepodařilo načíst.
          <Button size="sm" variant="outline" onclick={refreshActivity}>Obnovit souhrn</Button>
        </div>
      {:else}
        <InvoiceSummary
          bind:this={cards}
          {filters}
          slug={profile.slug}
          activity={serverPage ? serverPage[2] : activity.current}
          balances={summary}
          onperiod={report.select}
          unpaidHref={status === "all" || status === "issued" ? href("unpaid", search) : undefined}
          overdueHref={status !== "overdue" ? href("overdue", search) : undefined}
        />
      {/if}
    {/if}
  </div>
{/if}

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
    {#if limit !== defaultPageSize}<input type="hidden" name="limit" value={limit} />{/if}
    {#if order}
      <input type="hidden" name="sort" value={order.sort} />
      <input type="hidden" name="direction" value={order.direction} />
    {/if}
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
</noscript>

<div class="grid min-w-0 gap-3">
  <div
    class={[
      "grid min-w-0 items-center gap-2 noscript:hidden",
      showTagFilter
        ? "grid-cols-[1.15fr_1fr] md:grid-cols-[12rem_minmax(8rem,12rem)_minmax(0,1fr)_auto]"
        : "min-[30rem]:grid-cols-[12rem_minmax(0,1fr)] md:grid-cols-[12rem_minmax(0,1fr)_auto]",
    ]}
  >
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="outline"
            aria-label={"Stav faktur · " +
              groups[status] +
              " (" +
              (listing.error ? "—" : (totals?.[status] ?? "…")) +
              ")"}
            bind:ref={statusSelect}
            class="w-full min-w-0 justify-between font-normal tabular-nums max-md:h-11 max-[23rem]:px-2"
          >
            <span class="truncate">
              {groups[status]} ({listing.error ? "—" : (totals?.[status] ?? "…")})
            </span><ChevronDown class="text-muted-foreground" />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="start"
        class="w-(--bits-dropdown-menu-anchor-width) min-w-48 rounded-lg"
      >
        <DropdownMenu.RadioGroup
          value={status}
          onValueChange={(value) => show(value as Group, text)}
        >
          {#each tabs as tab}
            <DropdownMenu.RadioItem value={tab} closeOnSelect class="min-h-9 max-md:min-h-11">
              {groups[tab]}
              <span class="ml-auto text-muted-foreground tabular-nums">
                {listing.error ? "—" : (totals?.[tab] ?? "…")}
              </span>
            </DropdownMenu.RadioItem>
          {/each}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    {#if showTagFilter}
      <InvoiceTagPicker
        organizationId={profile.id}
        {editable}
        filter={activeTag}
        onfilter={(value) => show(status, text, 0, false, value)}
        refresh={refreshTags}
      />
    {/if}
    <div
      class={[
        "flex min-w-0 items-center gap-2 min-[54rem]:max-w-96",
        showTagFilter && "max-md:col-span-full",
      ]}
    >
      <InputGroup.Root class="min-w-0 max-md:h-11">
        <InputGroup.Input
          type="search"
          bind:value={text}
          maxlength={200}
          autocomplete="off"
          placeholder={customer ? "Číslo, položka, částka" : "Číslo, odběratel, částka"}
          aria-label="Hledat fakturu"
        />
        <InputGroup.Addon>
          {#if loading}<LoaderCircle
              class="animate-spin motion-reduce:animate-none"
            />{:else}<Search />{/if}
        </InputGroup.Addon>
      </InputGroup.Root>
      <InvoiceSortMenu
        {order}
        {defaultOrder}
        fields={sortFields.filter((field) => field !== "tags" || tagColumn)}
        href={sortHref}
      />
    </div>
    <div class="flex items-center justify-between gap-3 max-[54rem]:hidden">
      {#if !customer && status !== "draft" && !report.hidden}
        <span class="text-[13px] text-muted-foreground max-lg:hidden">Všechny roky</span>
      {/if}
      <InvoiceColumns
        {userId}
        profileId={profile.id}
        drafts={status === "draft"}
        customer={!!customer}
        hasTags={tagColumn}
        bind:columns
      />
    </div>
    {#if !customer && status !== "draft" && !report.hidden}<span
        class="col-span-full text-xs text-muted-foreground lg:hidden"
      >
        Seznam faktur · všechny roky
      </span>{/if}
  </div>
  {#if order}
    <Button
      size="sm"
      variant="secondary"
      class={[
        "w-fit",
        !hiddenOrder && (order.sort === "symbol" ? "lg:hidden" : "min-[54rem]:hidden"),
      ]}
      href={sortHref(null)}
      data-sveltekit-reset={false}
      title="Zrušit řazení"
      aria-label={"Zrušit řazení podle sloupce " + columnLabels[order.sort]}
    >
      {columnLabels[order.sort]}
      {order.direction === "asc" ? "vzestupně" : "sestupně"}
      <X />
    </Button>
  {/if}
  {#if tagProblem}
    <div role="alert" class="text-destructive flex items-center justify-between gap-2 text-sm">
      {tagProblem}<Button
        variant="ghost"
        size="icon-sm"
        aria-label="Skrýt zprávu"
        onclick={() => (tagProblem = "")}
      >
        <X />
      </Button>
    </div>
  {/if}
  {#if labels.error && !listing.error}
    <div role="alert" class="text-destructive flex flex-wrap items-center gap-2 text-sm">
      Štítky se nepodařilo načíst.
      <Button
        size="sm"
        class="max-md:h-11"
        variant="outline"
        disabled={labels.loading}
        onclick={() => labels.refresh().catch(() => {})}
      >
        Obnovit štítky
      </Button>
    </div>
  {/if}
  <section class="min-w-0" aria-label="Výsledky faktur" aria-busy={loading}>
    {#if listing.error || (serverPage && !result)}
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
  </section>
</div>
{#if management}
  {#key management}
    {#if management.kind === "tags" || management.kind === "new-tag"}
      <InvoiceTagPicker
        organizationId={profile.id}
        targets={currentTargets}
        anchor={management.trigger ?? statusSelect ?? undefined}
        create={management.kind === "new-tag"}
        refresh={refreshTags}
        onclose={closeManagement}
      />
    {:else if management.kind === "export"}
      <InvoiceExportDialog {profile} targets={management.targets} onclose={closeManagement} />
    {:else if management.kind === "numbers"}
      <InvoiceNumberDialog
        organizationId={profile.id}
        targets={management.targets}
        refresh={refreshSelection}
        onclose={closeManagement}
      />
    {:else}
      <InvoiceBatchDialog
        action={management.kind}
        organizationId={profile.id}
        targets={management.targets}
        refresh={refreshSelection}
        onclose={closeManagement}
      />
    {/if}
  {/key}
{/if}
<InvoiceQuickActions
  bind:this={quickActions}
  {profile}
  refresh={refreshAfterAction}
  fallback={focusTarget}
/>
