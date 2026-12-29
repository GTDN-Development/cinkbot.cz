<script lang="ts">
  import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    BellRing,
    Copy,
    Download,
    Ellipsis,
    Eye,
    FileText,
    ChevronUp,
    LockKeyhole,
    MailWarning,
    Pencil,
    Send,
    Plus,
    X,
    Wallet,
    Undo2,
  } from "@lucide/svelte";
  import * as ActionBar from "@cinkbot/ui/action-bar";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import * as Item from "@cinkbot/ui/item";
  import * as Table from "@cinkbot/ui/table";
  import { invoiceHref } from "../navigation.ts";
  import { compactLayout, type WorkspaceData } from "../workspace.ts";
  import { date, money, wrapAmount } from "./format.ts";
  import { amount as formatTotal } from "../dashboard/format.ts";
  import { emailStatus } from "./InvoiceEmails.svelte";
  import {
    newestIssued,
    nextOrder,
    columnLabels,
    type SortColumn,
    type InvoiceOrder,
  } from "./invoice-sorting.ts";
  import { defaultColumns } from "./InvoiceColumns.svelte";
  import InvoiceTags from "./InvoiceTags.svelte";
  import InvoiceManagementMenu, { type ManagementActions } from "./InvoiceManagementMenu.svelte";
  import InvoiceStatus, { isOverdue } from "./InvoiceStatus.svelte";
  import type { QuickAction } from "./InvoiceQuickActions.svelte";
  import type { InvoiceRow as Row } from "./list-rows.ts";

  let {
    rows,
    order,
    defaultOrder = newestIssued,
    sortHref,
    profile,
    drafts,
    columns = defaultColumns,
    hasTags = false,
    customerName,
    onaction,
    checked = $bindable([]),
    management,
  }: {
    rows: Row[];
    order: InvoiceOrder;
    defaultOrder?: InvoiceOrder;
    sortHref: (by: InvoiceOrder) => string;
    profile: WorkspaceData["profile"];
    drafts: boolean;
    columns?: typeof defaultColumns;
    hasTags?: boolean;
    customerName?: string;
    onaction: (action: QuickAction, invoice: Row) => void;
    checked?: string[];
    management?: ManagementActions;
  } = $props();

  const displayedOrder = $derived(order ?? defaultOrder);
  const showTags = $derived(columns.tags && (hasTags || rows.some((row) => row.tags.length)));
  const editable = $derived(profile.role !== "accountant");
  const canLock = $derived(profile.role !== "clerk");
  const selectable = $derived(editable ? rows : rows.filter((row) => row.status === "issued"));
  const canSelect = $derived(!!management && selectable.length > 0);
  const selected = $derived(selectable.filter((item) => checked.includes(item.id)));
  const all = $derived(selected.length === selectable.length);
  const selectedTotal = $derived(
    formatTotal(selected.reduce((sum, row) => sum + BigInt(row.totals.grossHalere), 0n).toString())
  );
  const initialLayout = compactLayout("(width < 54rem)");
  let compactWidth = $state<number>();
  const compact = $derived(compactWidth === undefined ? initialLayout.current : compactWidth > 0);
  const saved = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });

  let lastCheckbox: HTMLElement | undefined;
  let actionsButton: HTMLButtonElement | null = $state(null);

  // Safari doesn't focus buttons on a pointer click.
  function rememberCheckbox(event: Event) {
    lastCheckbox = event.currentTarget as HTMLElement;
  }

  function clearSelection(event?: MouseEvent) {
    checked = [];
    const target = lastCheckbox?.isConnected
      ? lastCheckbox
      : document.querySelector<HTMLElement>("[data-invoice-selection]");
    // Pointer dismissal should keep the reader's place. A keyboard user
    // needs to see the checkbox that receives focus when the bar disappears.
    target?.focus({ preventScroll: !!event?.detail });
  }

  function destination(invoice: Row) {
    return invoiceHref(
      profile.slug,
      invoice.id,
      editable && invoice.status === "draft" ? "edit" : undefined
    );
  }

  function customer(invoice: Row) {
    return invoice.customer?.fields.name || "Bez odběratele";
  }
</script>

{#snippet actions(invoice: Row)}
  {@const pdfLabel = invoice.status === "draft" ? "Náhled PDF" : "Stáhnout PDF"}
  {@const PdfIcon = invoice.status === "draft" ? FileText : Download}
  {#if editable}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            class="data-open:bg-muted @max-[51rem]/invoices:size-11 noscript:hidden"
          >
            <Ellipsis /><span class="sr-only">Akce pro {invoice.number ?? customer(invoice)}</span>
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="end"
        class="w-56 rounded-lg [&_[data-slot=dropdown-menu-item]]:min-h-9 max-md:[&_[data-slot=dropdown-menu-item]]:min-h-11"
      >
        <DropdownMenu.Item class="max-md:min-h-11">
          {#snippet child({ props })}
            <a {...props} href={invoiceHref(profile.slug, invoice.id)}><Eye />Zobrazit detail</a>
          {/snippet}
        </DropdownMenu.Item>
        <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("pdf", invoice)}>
          <PdfIcon />{pdfLabel}
        </DropdownMenu.Item>
        {#if invoice.status === "issued"}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("email", invoice)}>
            <Send />Odeslat e-mailem
          </DropdownMenu.Item>
        {/if}
        {#if !invoice.credit && invoice.settlement?.outstandingHalere}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("payment", invoice)}>
            <Wallet />Zapsat úhradu
          </DropdownMenu.Item>
        {:else if !invoice.credit && invoice.settlement?.overpaidHalere}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("refund", invoice)}>
            <Undo2 />Zapsat vratku
          </DropdownMenu.Item>
        {/if}
        {#if isOverdue(invoice, invoice.settlement)}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("reminder", invoice)}>
            <BellRing />Poslat upomínku
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Separator />
        {#if !invoice.lockedAt && !invoice.credit && !invoice.settlement?.creditedHalere}
          <DropdownMenu.Item class="max-md:min-h-11">
            {#snippet child({ props })}
              <a {...props} href={invoiceHref(profile.slug, invoice.id, "edit")}>
                <Pencil />{invoice.status === "draft" ? "Upravit koncept" : "Upravit fakturu"}
              </a>
            {/snippet}
          </DropdownMenu.Item>
        {/if}
        {#if !invoice.credit}
          <DropdownMenu.Item class="max-md:min-h-11">
            {#snippet child({ props })}
              <a {...props} href={invoiceHref(profile.slug, invoice.id, "copy")}>
                <Copy />Duplikovat
              </a>
            {/snippet}
          </DropdownMenu.Item>
        {/if}
        {#if management}
          <InvoiceManagementMenu {management} targets={[invoice]} {editable} {canLock} />
        {/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {:else}
    <Button
      variant="ghost"
      size="icon-sm"
      class="@max-[51rem]/invoices:size-11 noscript:hidden"
      aria-label={pdfLabel + " · " + (invoice.number ?? customer(invoice))}
      title={pdfLabel}
      onclick={() => onaction("pdf", invoice)}
    >
      <PdfIcon />
    </Button>
  {/if}
{/snippet}

{#snippet title(invoice: Row, mobile = false)}
  {@const label = customerName
    ? invoice.firstItemName || (invoice.number ? "Faktura" : "Koncept")
    : customer(invoice)}
  <a
    href={destination(invoice)}
    title={label}
    class={[
      "block w-fit max-w-full rounded-sm font-semibold wrap-anywhere hover:underline focus-visible:outline-none",
      mobile
        ? "focus-visible:after:ring-ring after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
        : "focus-visible:ring-ring/50 focus-visible:ring-[3px]",
    ]}
  >
    {#if mobile}
      {#if invoice.number}<span class="sr-only">{invoice.number} · </span>{/if}
      <span class="line-clamp-2">{label}</span>
    {:else}
      <span class="@max-[76rem]/invoices:line-clamp-3">{label}</span>
    {/if}
  </a>
  {#if customerName}
    {#if customerName !== customer(invoice)}
      <p class="truncate text-[13px] text-muted-foreground">{customer(invoice)}</p>
    {/if}
  {:else if (mobile || columns.description) && invoice.firstItemName}
    <p class="truncate text-[13px] text-muted-foreground">
      {invoice.firstItemName}
    </p>
  {/if}
{/snippet}

{#snippet notes(invoice: Row)}
  {#if invoice.lockedAt}
    <p class="flex items-center gap-1 text-[13px] text-muted-foreground">
      <LockKeyhole class="size-3.5 shrink-0" />Zamčeno
    </p>
  {/if}
  {#if invoice.emailProblem}
    {@const problem = invoice.emailProblem}
    <p class="text-destructive flex items-center gap-1 text-[13px]">
      <MailWarning class="size-3.5 shrink-0" />
      {problem.kind === "reminder" ? "Upomínka" : "E-mail"} · {emailStatus[problem.status]}
    </p>
  {/if}
  {#if invoice.credit}
    <p class="text-[13px] wrap-anywhere text-muted-foreground">
      K faktuře {invoice.credit.originalNumber}
    </p>
  {:else if invoice.settlement?.creditedHalere && invoice.settlement.status !== "credited"}
    <p class="text-[13px] wrap-anywhere text-muted-foreground">
      {invoice.supplier.fields.vatStatus === "payer" ? "Dobropis" : "Storno"}
      {wrapAmount(money(-invoice.settlement.creditedHalere))}
    </p>
  {/if}
  {#if invoice.lastReminderAt}
    <p class="text-[13px] text-muted-foreground">
      Poslední upomínka <time datetime={invoice.lastReminderAt}>
        {date(invoice.lastReminderAt)}
      </time>
      · celkem {invoice.reminderCount}
    </p>
  {/if}
{/snippet}

{#snippet due(invoice: Row)}
  {#if invoice.status === "issued" && !invoice.credit}
    <time
      datetime={invoice.dueDate}
      class={isOverdue(invoice, invoice.settlement) ? "text-destructive" : ""}
    >
      {date(invoice.dueDate)}
    </time>
  {:else}
    <span class="text-muted-foreground">—</span>
  {/if}
{/snippet}

{#snippet amount(row: Row)}
  {wrapAmount(money(row.totals.grossHalere))}
  {#if row.settlement?.status === "partial" || (row.settlement?.creditedHalere && row.settlement.outstandingHalere)}
    <span class="block text-[13px] font-normal text-muted-foreground">
      Zbývá <span class="inline-block max-w-full">
        {wrapAmount(money(row.settlement.outstandingHalere))}
      </span>
    </span>
  {:else if row.settlement?.status === "overpaid"}
    <span class="block text-[13px] font-normal text-muted-foreground">
      {row.settlement.creditedHalere ? "Vrátit" : "Navíc"}
      <span class="inline-block max-w-full">
        {wrapAmount(money(row.settlement.overpaidHalere))}
      </span>
    </span>
  {/if}
{/snippet}

{#snippet heading(key: SortColumn, width = "")}
  {@const current = displayedOrder?.sort === key ? displayedOrder.direction : null}
  {@const next = nextOrder(key, order)}
  {@const action = !next
    ? "Zrušit řazení"
    : next.direction === "asc"
      ? "Seřadit vzestupně"
      : "Seřadit sestupně"}
  {@const Icon = current === "asc" ? ArrowUp : current === "desc" ? ArrowDown : ArrowUpDown}
  <Table.Head
    scope="col"
    class={width}
    aria-label={key === "symbol" ? "VS" : columnLabels[key]}
    aria-sort={current === "asc" ? "ascending" : current === "desc" ? "descending" : "none"}
  >
    <Button
      variant="ghost"
      size="sm"
      class={[
        "-mx-1.5 gap-1 px-1.5 @max-[76rem]/invoices:text-[0.8125rem]",
        current && order && "bg-accent text-accent-foreground",
      ]}
      title={columnLabels[key] + " · " + action}
      aria-label={columnLabels[key] + " · " + action}
      href={sortHref(next)}
      data-sveltekit-reset={false}
    >
      {key === "symbol" ? "VS" : columnLabels[key]}
      <Icon
        aria-hidden="true"
        class={["size-3.5 @max-[76rem]/invoices:size-3", !current && "text-muted-foreground"]}
      />
    </Button>
  </Table.Head>
{/snippet}

{#snippet choose(row: Row)}
  {#if editable || row.status === "issued"}
    <Checkbox
      data-invoice-selection
      onfocus={rememberCheckbox}
      onclick={rememberCheckbox}
      aria-label={"Vybrat fakturu " + (row.number || customer(row))}
      checked={checked.includes(row.id)}
      class="@max-[51rem]/invoices:size-5 @max-[51rem]/invoices:after:-inset-y-3"
      onCheckedChange={(active) =>
        (checked = active ? [...checked, row.id] : checked.filter((id) => id !== row.id))}
    />
  {/if}
{/snippet}

<!-- Measure only the table controls' breakpoint. Observing the list itself also
     watches its height, which changes when cards replace rows and retriggers the observer. -->
<span
  aria-hidden="true"
  class="absolute h-0 w-px @min-[51rem]/invoices:w-0"
  bind:clientWidth={compactWidth}
></span>

{#if management && selected.length}
  <ActionBar.Root label="Vybrané faktury" actionsLabel="Hromadné akce" ondismiss={clearSelection}>
    {#snippet selection()}
      <div
        role="status"
        aria-atomic="true"
        class="flex min-w-0 items-center gap-3 text-sm whitespace-nowrap tabular-nums"
      >
        <span class="font-medium">
          <span class="max-sm:sr-only">Vybráno</span>{" "}{selected.length} z {selectable.length}
        </span>
        <span
          class="hidden min-w-0 truncate border-l pl-3 text-muted-foreground @min-[51rem]/invoices:inline"
        >
          Celkem <span class="ml-1 font-semibold text-foreground">{selectedTotal}</span>
        </span>
      </div>
      {#if compact && !all}
        <Button
          variant="link"
          size="sm"
          class="h-11 px-1 text-[13px]"
          aria-label="Vybrat stránku"
          onclick={() => {
            checked = selectable.map(({ id }) => id);
            actionsButton?.focus();
          }}
        >
          <span class="max-[26rem]:hidden">Vybrat stránku</span>
          <span class="min-[26rem]:hidden">Vše</span>
        </Button>
      {/if}
    {/snippet}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger bind:ref={actionsButton}>
        {#snippet child({ props })}
          <ActionBar.Button
            {...props}
            class="rounded-lg max-md:h-11 max-[22rem]:px-1.5 max-[22rem]:text-xs"
          >
            Hromadné akce <ChevronUp />
          </ActionBar.Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        side="top"
        sideOffset={12}
        collisionPadding={8}
        align="end"
        class="w-56 rounded-lg"
      >
        <InvoiceManagementMenu {management} targets={selected} {editable} {canLock} bulk />
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <ActionBar.Button
      size="icon-sm"
      class="rounded-lg max-md:size-11 max-[22rem]:w-10"
      variant="ghost"
      aria-label="Zrušit výběr"
      onclick={clearSelection}
    >
      <X />
    </ActionBar.Button>
  </ActionBar.Root>
{/if}

{#if compact}
  <Item.Group aria-label="Faktury" class="gap-0 overflow-hidden rounded-xl border">
    {#each rows as row (row.id)}
      <Item.Root
        role="listitem"
        data-state={canSelect && checked.includes(row.id) ? "selected" : undefined}
        class="data-[state=selected]:bg-accent/40 relative min-w-0 flex-col flex-nowrap items-stretch gap-2 rounded-none border-0 border-foreground/15 px-4 pt-0.5 pb-3.5 not-first:border-t hover:bg-muted/40"
      >
        <div class="-mb-2 flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground">
          {#if canSelect && (editable || row.status === "issued")}
            <div class="relative z-1 noscript:hidden">{@render choose(row)}</div>
          {/if}
          <dl class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 tabular-nums">
            {#if row.number}
              <div class="font-medium wrap-anywhere text-foreground">
                <dt class="sr-only">Číslo</dt>
                <dd>{row.number}</dd>
              </div>
            {/if}
            {#if row.status === "draft"}
              <div class="flex flex-wrap gap-x-1">
                <dt>Uloženo</dt>
                <dd>
                  <time datetime={row.updatedAt}>{saved.format(new Date(row.updatedAt))}</time>
                </dd>
              </div>
            {:else}
              <div class="flex flex-wrap gap-x-1">
                <dt class="max-[24rem]:sr-only">Vystaveno</dt>
                <dd><time datetime={row.issueDate}>{date(row.issueDate)}</time></dd>
              </div>
            {/if}
          </dl>
          <Item.Actions class="relative z-1 -mr-3 ml-auto">{@render actions(row)}</Item.Actions>
        </div>
        <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <Item.Content class="min-w-0 grow basis-28 gap-0.5 text-[15px]">
            {@render title(row, true)}
          </Item.Content>
          <dl class="ml-auto max-w-full text-right tabular-nums">
            <dt class="sr-only">Částka</dt>
            <dd class="text-base font-semibold wrap-anywhere">{@render amount(row)}</dd>
          </dl>
        </div>
        <dl class="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <div>
            <dt class="sr-only">Stav</dt>
            <dd class="flex"><InvoiceStatus invoice={row} settlement={row.settlement} /></dd>
          </div>
          {#if row.status === "issued" && !row.credit}
            <div class="flex gap-1 text-muted-foreground tabular-nums">
              <dt>Splatnost</dt>
              <dd><time datetime={row.dueDate}>{date(row.dueDate)}</time></dd>
            </div>
          {/if}
        </dl>
        <div class="hidden space-y-0.5 has-[p]:block">{@render notes(row)}</div>
        {#if row.tags.length}
          <div class="min-w-0 has-[button]:-my-1 [&_button]:min-h-9">
            <InvoiceTags
              tags={row.tags}
              compact
              onedit={editable && management
                ? (trigger) => management?.open("tags", [row], trigger)
                : undefined}
            />
          </div>
        {/if}
      </Item.Root>
    {/each}
  </Item.Group>
{:else}
  <div class="min-w-0 overflow-hidden rounded-xl border">
    <Table.Root aria-label="Faktury" class="table-fixed">
      <Table.Header>
        <Table.Row class="hover:bg-transparent">
          {#if canSelect}
            <Table.Head scope="col" class="w-10 pl-4 noscript:hidden">
              <Checkbox
                data-invoice-selection
                onfocus={rememberCheckbox}
                onclick={rememberCheckbox}
                aria-label="Vybrat všechny faktury na stránce"
                checked={all}
                indeterminate={selected.length > 0 && !all}
                onCheckedChange={(active) =>
                  (checked = active ? selectable.map(({ id }) => id) : [])}
              />
            </Table.Head>
          {/if}
          {#if !drafts}
            {@render heading(
              "number",
              "w-24 @min-[60rem]/invoices:w-26 @min-[76rem]/invoices:w-[11%]" +
                (canSelect ? "" : " pl-4")
            )}
            {#if columns.symbol}{@render heading(
                "symbol",
                "w-[6.25rem] @max-[60rem]/invoices:hidden"
              )}{/if}
          {/if}
          {@render heading(
            customerName ? "description" : "customer",
            drafts && !canSelect ? "pl-4" : ""
          )}
          {#if showTags}{@render heading(
              "tags",
              "w-22 @min-[60rem]/invoices:w-28 @min-[76rem]/invoices:w-[15%]"
            )}{/if}
          {#if drafts}
            {#if columns.itemCount}{@render heading("itemCount", "w-[12%] text-right")}{/if}
            {#if columns.saved}{@render heading("saved", "w-[23%]")}{/if}
          {:else}
            {#if columns.issueDate}{@render heading(
                "issueDate",
                "w-24 px-1.5 @min-[76rem]/invoices:w-[9%]"
              )}{/if}
            {#if columns.dueDate}{@render heading(
                "dueDate",
                "w-[5.625rem] px-1.5 @min-[76rem]/invoices:w-[9%]"
              )}{/if}
          {/if}
          {#if columns.amount}{@render heading(
              "amount",
              "w-30 text-right @min-[76rem]/invoices:w-[13%]"
            )}{/if}
          {#if !drafts && columns.status}
            {@render heading("status", "w-32 @min-[76rem]/invoices:w-36")}
          {:else if drafts && editable}<Table.Head scope="col" class="w-32">
              <span class="sr-only">Úpravy</span>
            </Table.Head>{/if}
          <Table.Head scope="col" class="w-10 @min-[60rem]/invoices:w-12">
            <span class="sr-only">Akce</span>
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each rows as row (row.id)}
          <Table.Row
            class="data-[state=selected]:bg-accent/40"
            data-state={canSelect && checked.includes(row.id) ? "selected" : undefined}
          >
            {#if canSelect}
              <Table.Cell class="pl-4 noscript:hidden">{@render choose(row)}</Table.Cell>
            {/if}
            {#if !drafts}
              <Table.Cell class={["wrap-anywhere whitespace-normal", !canSelect && "pl-4"]}>
                {#if row.number}
                  <a class="font-semibold hover:underline" href={destination(row)}>{row.number}</a>
                {:else}
                  <span class="text-[13px] text-muted-foreground">Bez čísla</span>
                {/if}
                {#if columns.symbol && row.variableSymbol}
                  <p class="text-xs text-muted-foreground @min-[60rem]/invoices:hidden">
                    VS {row.variableSymbol}
                  </p>
                {/if}
              </Table.Cell>
              {#if columns.symbol}
                <Table.Cell
                  class="wrap-anywhere whitespace-normal tabular-nums @max-[60rem]/invoices:hidden"
                >
                  {row.variableSymbol ?? "—"}
                </Table.Cell>
              {/if}
            {/if}
            <Table.Cell class={["py-3 whitespace-normal", drafts && !canSelect && "pl-4"]}>
              {@render title(row)}
              {@render notes(row)}
            </Table.Cell>
            {#if showTags}
              <Table.Cell>
                {#if management && editable}
                  <InvoiceTags
                    tags={row.tags}
                    compact
                    onedit={(trigger) => management?.open("tags", [row], trigger)}
                  />
                  {#if !row.tags.length}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      class="text-muted-foreground"
                      aria-label={"Přidat štítek · " + (row.number ?? customer(row))}
                      title="Přidat štítek"
                      onclick={(e) => management?.open("tags", [row], e.currentTarget)}
                    >
                      <Plus class="size-3.5" />
                    </Button>
                  {/if}
                {:else}
                  <InvoiceTags tags={row.tags} compact />
                {/if}
              </Table.Cell>
            {/if}
            {#if drafts}
              {#if columns.itemCount}<Table.Cell class="text-right tabular-nums">
                  {row.itemCount}
                </Table.Cell>{/if}
              {#if columns.saved}
                <Table.Cell class="whitespace-normal">
                  <time datetime={row.updatedAt}>{saved.format(new Date(row.updatedAt))}</time>
                </Table.Cell>
              {/if}
            {:else}
              {#if columns.issueDate}
                <Table.Cell class="px-1.5 whitespace-normal">
                  {row.status === "issued" ? date(row.issueDate) : "—"}
                </Table.Cell>
              {/if}
              {#if columns.dueDate}<Table.Cell class="px-1.5 whitespace-normal">
                  {@render due(row)}
                </Table.Cell>{/if}
            {/if}
            {#if columns.amount}
              <Table.Cell
                class="text-right font-semibold text-balance wrap-anywhere whitespace-normal tabular-nums"
              >
                {@render amount(row)}
              </Table.Cell>
            {/if}
            {#if !drafts && columns.status}
              <Table.Cell><InvoiceStatus invoice={row} settlement={row.settlement} /></Table.Cell>
            {:else if drafts && editable}
              <Table.Cell class="text-right">
                <Button size="sm" variant="outline" href={destination(row)}>
                  <Pencil />Pokračovat
                </Button>
              </Table.Cell>
            {/if}
            <Table.Cell class="p-0 text-center">
              {@render actions(row)}
            </Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  </div>
{/if}
