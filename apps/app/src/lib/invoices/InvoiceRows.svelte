<script lang="ts">
  import {
    BellRing,
    Copy,
    Download,
    Ellipsis,
    Eye,
    FileText,
    Hash,
    LockKeyhole,
    MailWarning,
    Pencil,
    Send,
    Tags,
    X,
    Wallet,
    Undo2,
  } from "@lucide/svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Invoice, InvoiceList } from "@cinkbot/core/invoice";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import * as Item from "@cinkbot/ui/item";
  import * as Table from "@cinkbot/ui/table";
  import { invoiceHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { date, money } from "./format.ts";
  import { emailStatus } from "./InvoiceEmails.svelte";
  import InvoiceTags from "./InvoiceTags.svelte";
  import InvoiceNumberDialog, { canRenumber } from "./InvoiceNumberDialog.svelte";
  import InvoiceTagDialog from "./InvoiceTagDialog.svelte";
  import InvoiceStatus, { isOverdue } from "./InvoiceStatus.svelte";
  import type { QuickAction } from "./InvoiceQuickActions.svelte";

  type Row = InvoiceList["items"][number];

  let {
    rows,
    profile,
    drafts,
    customerName,
    onaction,
    refreshRows,
  }: {
    rows: Row[];
    profile: WorkspaceData["profile"];
    drafts: boolean;
    customerName?: string;
    onaction: (action: QuickAction, invoice: Row) => void;
    refreshRows?: () => Promise<void>;
  } = $props();

  const editable = $derived(profile.role !== "accountant");
  const canSelect = $derived(editable && !!refreshRows);
  let checked = $state.raw<string[]>([]);
  const selected = $derived(rows.filter((item) => checked.includes(item.id)));
  const all = $derived(selected.length === rows.length);
  let targets = $state.raw<Row[]>([]);
  let renumbering = $state.raw<Row[]>([]);
  const compact = new MediaQuery("(width < 48rem)", true);
  const saved = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function refreshSelection() {
    await refreshRows?.();
    checked = [];
  }

  function destination(invoice: Invoice) {
    return invoiceHref(
      profile.slug,
      invoice.id,
      editable && invoice.status === "draft" ? "edit" : undefined
    );
  }

  function customer(invoice: Invoice) {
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
            class="data-open:bg-muted max-md:size-11 noscript:hidden"
          >
            <Ellipsis /><span class="sr-only">Akce pro {invoice.number ?? customer(invoice)}</span>
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-48">
        <DropdownMenu.Item class="max-md:min-h-11">
          {#snippet child({ props })}
            <a {...props} href={invoiceHref(profile.slug, invoice.id)}><Eye />Zobrazit detail</a>
          {/snippet}
        </DropdownMenu.Item>
        {#if canSelect}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => (targets = [invoice])}>
            <Tags />Štítky
          </DropdownMenu.Item>
          {#if canRenumber(invoice)}
            <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => (renumbering = [invoice])}>
              <Hash />Číslo a VS
            </DropdownMenu.Item>
          {/if}
        {/if}
        {#if !invoice.lockedAt && !invoice.credit && !invoice.settlement?.creditedHalere}
          <DropdownMenu.Item class="max-md:min-h-11">
            {#snippet child({ props })}
              <a {...props} href={invoiceHref(profile.slug, invoice.id, "edit")}>
                <Pencil />{invoice.status === "draft" ? "Upravit koncept" : "Upravit fakturu"}
              </a>
            {/snippet}
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("pdf", invoice)}>
          <PdfIcon />{pdfLabel}
        </DropdownMenu.Item>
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
        {#if invoice.status === "issued"}
          <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => onaction("email", invoice)}>
            <Send />Odeslat e-mailem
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
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {:else}
    <Button
      variant="ghost"
      size="icon-sm"
      class="max-md:size-11 noscript:hidden"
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
    ? invoice.items[0]?.name || (invoice.number ? "Faktura" : "Koncept")
    : customer(invoice)}
  <a
    href={destination(invoice)}
    class="focus-visible:ring-ring/50 block w-fit max-w-full rounded-sm font-semibold wrap-anywhere hover:underline focus-visible:ring-[3px] focus-visible:outline-none"
  >
    {invoice.number && mobile ? invoice.number + " · " + label : label}
  </a>
  {#if customerName}
    {#if customerName !== customer(invoice)}
      <p class="truncate text-[13px] text-muted-foreground">{customer(invoice)}</p>
    {/if}
  {:else if invoice.items[0]?.name}
    <p class="truncate text-[13px] text-muted-foreground">
      {invoice.items[0].name}
    </p>
  {/if}
  {#if invoice.tags.length}
    <div class="mt-1">
      <InvoiceTags tags={invoice.tags} compact />
    </div>
  {/if}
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
      {money(-invoice.settlement.creditedHalere)}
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
  {money(row.totals.grossHalere)}
  {#if row.settlement?.status === "partial" || (row.settlement?.creditedHalere && row.settlement.outstandingHalere)}
    <span class="block text-[13px] font-normal text-muted-foreground">
      Zbývá {money(row.settlement.outstandingHalere)}
    </span>
  {:else if row.settlement?.status === "overpaid"}
    <span class="block text-[13px] font-normal text-muted-foreground">
      {row.settlement.creditedHalere ? "Vrátit" : "Navíc"}
      {money(row.settlement.overpaidHalere)}
    </span>
  {/if}
{/snippet}

{#snippet choose(row: Row)}
  <Checkbox
    aria-label={"Vybrat fakturu " + (row.number || customer(row))}
    checked={checked.includes(row.id)}
    class="max-md:size-5"
    onCheckedChange={(active) =>
      (checked = active ? [...checked, row.id] : checked.filter((id) => id !== row.id))}
  />
{/snippet}

{#if canSelect && selected.length}
  <div
    class="sticky top-[var(--header-height)] z-6 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-3 py-1 shadow-sm"
    role="group"
    aria-label="Vybrané faktury"
  >
    <span class="text-sm font-medium tabular-nums" aria-live="polite">
      <span class="max-md:sr-only">Vybráno </span>{selected.length} z {rows.length}
    </span>
    {#if compact.current && !all}
      <Button
        variant="link"
        size="sm"
        class="h-11 px-0 text-[13px]"
        aria-label="Vybrat stránku"
        onclick={() => (checked = rows.map(({ id }) => id))}
      >
        <span class="max-[26rem]:hidden">Vybrat stránku</span>
        <span class="min-[26rem]:hidden">Vše</span>
      </Button>
    {/if}
    <div class="ml-auto flex items-center gap-1">
      {#if selected.some(canRenumber)}
        <Button
          size="sm"
          variant="outline"
          class="max-md:h-11"
          onclick={() => (renumbering = selected)}
        >
          <Hash class="max-[26rem]:hidden" />Číslo a VS
        </Button>
      {/if}
      <Button size="sm" class="max-md:h-11" onclick={() => (targets = selected)}>
        <Tags class="max-[26rem]:hidden" />Štítky
      </Button>
      <Button
        size="icon-sm"
        class="max-md:size-11"
        variant="ghost"
        aria-label="Zrušit výběr"
        onclick={() => (checked = [])}
      >
        <X />
      </Button>
    </div>
  </div>
{/if}

{#if canSelect && renumbering.length}
  <InvoiceNumberDialog
    organizationId={profile.id}
    targets={renumbering}
    refresh={refreshSelection}
    onclose={() => (renumbering = [])}
  />
{:else if canSelect && targets.length}
  <InvoiceTagDialog
    organizationId={profile.id}
    {targets}
    refresh={refreshSelection}
    onclose={() => (targets = [])}
  />
{/if}

{#if compact.current}
  <Item.Group aria-label="Faktury" class="gap-0 divide-y overflow-hidden rounded-xl border">
    {#each rows as row (row.id)}
      <Item.Root
        role="listitem"
        class="relative min-w-0 items-start gap-1.5 rounded-none border-none px-4 py-3"
      >
        {#if canSelect}<div class="relative z-1 mt-1.5 mr-2 noscript:hidden">
            {@render choose(row)}
          </div>{/if}
        <Item.Content class="min-w-0 pt-1 text-[15px] [&_a]:after:absolute [&_a]:after:inset-0">
          {@render title(row, true)}
        </Item.Content>
        <Item.Actions class="relative -mt-1 -mr-2">{@render actions(row)}</Item.Actions>
        <dl
          class="grid min-w-0 basis-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-[13px] tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
        >
          {#if row.status === "draft"}
            <dt>Uloženo</dt>
            <dd><time datetime={row.updatedAt}>{saved.format(new Date(row.updatedAt))}</time></dd>
          {:else}
            <dt>Vystaveno</dt>
            <dd>{date(row.issueDate)}</dd>
            {#if !row.credit}
              <dt>Splatnost</dt>
              <dd>{@render due(row)}</dd>
            {/if}
          {/if}
          <dt class="sr-only">Stav</dt>
          <dd class="col-start-1 row-start-3 mt-1.5 self-start justify-self-start">
            <InvoiceStatus invoice={row} settlement={row.settlement} />
          </dd>
          <dt class="sr-only">Částka</dt>
          <dd class="col-start-2 row-start-3 mt-1 text-right text-base font-semibold wrap-anywhere">
            {@render amount(row)}
          </dd>
        </dl>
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
                aria-label="Vybrat všechny faktury na stránce"
                checked={all}
                indeterminate={selected.length > 0 && !all}
                onCheckedChange={(active) => (checked = active ? rows.map(({ id }) => id) : [])}
              />
            </Table.Head>
          {/if}
          {#if !drafts}<Table.Head scope="col" class={["w-[15%]", !canSelect && "pl-4"]}>
              Číslo
            </Table.Head>{/if}
          <Table.Head scope="col" class={drafts && !canSelect ? "pl-4" : ""}>
            {customerName ? "První položka" : "Odběratel"}
          </Table.Head>
          {#if drafts}
            <Table.Head scope="col" class="w-[12%] text-right">Položky</Table.Head>
            <Table.Head scope="col" class="w-[23%]">Naposledy uloženo</Table.Head>
          {:else}
            <Table.Head scope="col" class="w-[13%]">Vystaveno</Table.Head>
            <Table.Head scope="col" class="w-[13%]">Splatnost</Table.Head>
          {/if}
          <Table.Head scope="col" class="w-[15%] text-right">Částka</Table.Head>
          {#if !drafts}<Table.Head scope="col" class="w-36 lg:w-40">Stav</Table.Head>
          {:else if editable}<Table.Head scope="col" class="w-32">
              <span class="sr-only">Úpravy</span>
            </Table.Head>{/if}
          <Table.Head scope="col" class="w-12 lg:w-14">
            <span class="sr-only">Akce</span>
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each rows as row (row.id)}
          <Table.Row>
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
              </Table.Cell>
            {/if}
            <Table.Cell class={["py-3 whitespace-normal", drafts && !canSelect && "pl-4"]}>
              {@render title(row)}
            </Table.Cell>
            {#if drafts}
              <Table.Cell class="text-right tabular-nums">{row.items.length}</Table.Cell>
              <Table.Cell class="whitespace-normal">
                <time datetime={row.updatedAt}>{saved.format(new Date(row.updatedAt))}</time>
              </Table.Cell>
            {:else}
              <Table.Cell class="whitespace-normal">
                {row.status === "issued" ? date(row.issueDate) : "—"}
              </Table.Cell>
              <Table.Cell class="whitespace-normal">{@render due(row)}</Table.Cell>
            {/if}
            <Table.Cell
              class="text-right font-semibold wrap-anywhere whitespace-normal tabular-nums"
            >
              {@render amount(row)}
            </Table.Cell>
            {#if !drafts}
              <Table.Cell><InvoiceStatus invoice={row} settlement={row.settlement} /></Table.Cell>
            {:else if editable}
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
