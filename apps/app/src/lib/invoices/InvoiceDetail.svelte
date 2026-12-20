<script lang="ts">
  import { untrack } from "svelte";
  import {
    ArrowLeft,
    Copy,
    Download,
    Ellipsis,
    Eye,
    History,
    LoaderCircle,
    Mail,
    Pencil,
    Trash2,
  } from "@lucide/svelte";
  import {
    invoiceBankAccount,
    type InvoicePayment,
    type InvoiceDetail as Detail,
  } from "@cinkbot/core/invoice";
  import type { InvoiceDelivery } from "@cinkbot/core/invoice-email";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { getInvoiceEmails } from "../invoices.remote.ts";
  import { invoiceHref, viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { date } from "./format.ts";
  import InvoiceHistory from "./InvoiceHistory.svelte";
  import InvoiceEmailDialog from "./InvoiceEmailDialog.svelte";
  import InvoiceEmails, { emailStatus, isPending } from "./InvoiceEmails.svelte";
  import InvoiceBreakdown from "./InvoiceBreakdown.svelte";
  import InvoicePayments from "./InvoicePayments.svelte";
  import InvoiceStatus, { isOverdue } from "./InvoiceStatus.svelte";

  let {
    profile,
    detail,
    payments,
    onpreview,
    ondownload,
    ondelete,
    printing,
    problem,
  }: {
    profile: WorkspaceData["profile"];
    detail: Detail;
    payments: InvoicePayment[] | null;
    onpreview: () => void;
    ondownload: () => void;
    ondelete: () => void;
    printing?: "preview" | "download";
    problem?: string;
  } = $props();

  type Party = NonNullable<Detail["invoice"]["customer"]>["fields"];

  const invoice = $derived(detail.invoice);
  const draft = $derived(invoice.status === "draft");
  const supplier = $derived(invoice.supplier.fields);
  const customer = $derived(invoice.customer);
  const editable = $derived(profile.role !== "accountant");
  const editHref = $derived(editable ? invoiceHref(profile.slug, invoice.id, "edit") : undefined);
  const busy = $derived(!!printing);
  const timestamp = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const corrected = $derived(detail.events.some((event) => event.type === "corrected"));
  const emails = $derived(
    draft ? undefined : getInvoiceEmails({ organizationId: profile.id, id: invoice.id })
  );
  let receipt = $state.raw<InvoiceDelivery>();
  const deliveries = $derived.by(() => {
    const items = emails && !emails.error ? (emails.current?.items ?? []) : [];
    // A confirmed request can be shown while the new history is still in flight.
    const last = receipt;
    return last?.invoiceId === invoice.id && !items.some((item) => item.id === last.id)
      ? [last, ...items]
      : items;
  });
  const latest = $derived(deliveries[0]);
  const sentInvoices = $derived(
    deliveries.filter((item) => item.kind === "invoice" && item.status === "sent")
  );
  const reminders = $derived(
    deliveries.filter((item) => item.kind === "reminder" && item.status === "sent")
  );
  const changedSinceSend = $derived(
    sentInvoices.length > 0 && !sentInvoices.some((item) => item.version === invoice.version)
  );

  async function refreshEmails(confirmed?: InvoiceDelivery) {
    if (confirmed) receipt = confirmed;
    try {
      await emails?.refresh();
    } catch {
      // The detail offers an explicit retry if the history cannot be loaded.
    } finally {
      if (confirmed && receipt === confirmed) receipt = undefined;
    }
  }

  $effect(() => {
    const request = emails;
    if (request && untrack(() => request.ready)) untrack(() => void refreshEmails());
  });

  $effect(() => {
    if (!emails || emails.loading || !deliveries.some(isPending)) return;
    const timer = setTimeout(() => void refreshEmails(), 2500);
    return () => clearTimeout(timer);
  });
</script>

{#snippet address(fields: Party)}
  {#if fields.street || fields.city || fields.postalCode}
    <p>
      {[fields.street, [fields.postalCode, fields.city].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", ")}
    </p>
  {/if}
  {#if fields.ico || fields.dic}
    <p class="text-[13px] text-muted-foreground">
      {#if fields.ico}IČO {fields.ico}{/if}{#if fields.ico && fields.dic}
        ·
      {/if}{#if fields.dic}DIČ {fields.dic}{/if}
    </p>
  {/if}
  {#if fields.email}<p class="text-[13px] text-muted-foreground">{fields.email}</p>{/if}
  {#if fields.phone}<p class="text-[13px] text-muted-foreground">{fields.phone}</p>{/if}
{/snippet}

<header class="mb-5">
  <Button
    href={viewHref(profile.slug, "invoices")}
    class="mb-1 -ml-2 text-muted-foreground max-md:h-11"
    size="sm"
    variant="ghost"
  >
    <ArrowLeft />Faktury
  </Button>
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere">
          {draft ? "Koncept faktury" : "Faktura " + invoice.number}
        </h1>
        <InvoiceStatus {invoice} settlement={detail.settlement} />
        {#if corrected}
          <a
            href="#historie"
            class="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:min-h-11"
          >
            <History class="size-3.5" />Historie změn
          </a>
        {/if}
      </div>
      <p class="mt-1 wrap-anywhere text-muted-foreground">
        {#if customer}{customer.fields.name} ·
        {/if}
        {#if invoice.issuedAt}
          vystaveno <time datetime={invoice.issuedAt}>
            {timestamp.format(new Date(invoice.issuedAt))}
          </time>
        {:else}
          uloženo <time datetime={invoice.updatedAt}>
            {timestamp.format(new Date(invoice.updatedAt))}
          </time>
        {/if}
      </p>
    </div>
    <div
      class={[
        "flex flex-wrap items-center gap-2 max-sm:w-full",
        !draft && editable && "max-sm:grid max-sm:grid-cols-2",
      ]}
      aria-busy={busy}
    >
      {#if !draft && editable}
        <Button href={editHref} variant="outline" class="max-md:h-11">
          <Pencil />Upravit
        </Button>
        <Button
          href={invoiceHref(profile.slug, invoice.id, "copy")}
          variant="outline"
          class="max-md:h-11 max-sm:flex-1"
        >
          <Copy />Duplikovat
        </Button>
      {/if}
      <Button
        variant="outline"
        class="max-md:h-11 max-sm:flex-1 noscript:hidden"
        onclick={onpreview}
        aria-busy={printing === "preview"}
        disabled={busy}
      >
        {#if printing === "preview"}<LoaderCircle
            class="animate-spin motion-reduce:animate-none"
          />{:else}<Eye />{/if}Náhled PDF
      </Button>
      {#if draft && editable}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="outline"
                size="icon"
                class="max-md:size-11 noscript:hidden"
                disabled={busy}
              >
                <Ellipsis /><span class="sr-only">Další akce</span>
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.Item class="max-md:min-h-11">
              {#snippet child({ props })}
                <a {...props} href={invoiceHref(profile.slug, invoice.id, "copy")}>
                  <Copy />Duplikovat
                </a>
              {/snippet}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              variant="destructive"
              class="max-md:min-h-11"
              onSelect={() => ondelete()}
            >
              <Trash2 />Smazat koncept
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <Button href={editHref} class="max-md:h-11 max-sm:w-full">
          <Pencil />Pokračovat v úpravách
        </Button>
      {:else if !draft}
        <Button
          variant={editable ? "outline" : "default"}
          class="max-md:h-11 max-sm:w-full noscript:hidden"
          onclick={ondownload}
          aria-busy={printing === "download"}
          disabled={busy}
        >
          {#if printing === "download"}<LoaderCircle
              class="animate-spin motion-reduce:animate-none"
            />{:else}<Download />{/if}Stáhnout PDF
        </Button>
        {#if editable}
          {#key invoice.id}
            <InvoiceEmailDialog
              settlement={detail.settlement}
              {profile}
              {invoice}
              {deliveries}
              historyError={!!emails?.error}
              refresh={refreshEmails}
            />
          {/key}
        {/if}
      {/if}
    </div>
  </div>
  <div role="status" class="empty:hidden">
    {#if latest}
      <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <a
          href="#emaily"
          class={[
            "inline-flex items-center gap-1.5 underline underline-offset-2 hover:text-foreground max-md:min-h-11",
            latest.status === "failed" || latest.status === "unknown"
              ? "text-destructive"
              : "text-muted-foreground",
          ]}
        >
          <Mail class="size-3.5" />{latest.kind === "reminder" ? "Upomínka" : "E-mail"} · {emailStatus[
            latest.status
          ]}
          {#if latest.version !== invoice.version}
            · verze {latest.version}{/if}
        </a>
        {#if changedSinceSend}
          <span class="font-medium">Faktura se od posledního odeslání změnila.</span>
        {/if}
      </div>
    {:else if emails && !emails.error}
      <p class="mt-2 flex items-center gap-1.5 text-[13px] text-muted-foreground noscript:hidden">
        {#if !emails.ready}
          <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" />Načítám historii
          e-mailů…
        {:else}
          <Mail class="size-3.5" />Z Cinkbotu zatím neodešel žádný e-mail s touto fakturou.
        {/if}
      </p>
    {/if}
  </div>
  {#if emails?.error}
    <div role="alert" class="text-destructive mt-2 flex flex-wrap items-center gap-2 text-sm">
      Historii e-mailů se nepodařilo načíst.
      <Button
        variant="outline"
        size="sm"
        class="max-md:h-11"
        disabled={emails.loading}
        onclick={() => refreshEmails()}
      >
        {#if emails.loading}<LoaderCircle
            class="animate-spin motion-reduce:animate-none"
          />Načítám…{:else}Načíst znovu{/if}
      </Button>
    </div>
  {/if}
  {#if busy}
    <p role="status" class="mt-2 text-sm text-muted-foreground sm:text-right">Připravuji PDF…</p>
  {:else if problem}
    <p role="alert" class="text-destructive mt-2 text-sm sm:text-right">{problem}</p>
  {/if}
</header>

<div
  class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem]"
>
  <div class="grid min-w-0 gap-4">
    <Card.Root size="sm">
      <Card.Content class="grid gap-4 wrap-anywhere sm:grid-cols-[1.25fr_1fr_1fr]">
        <section class="space-y-1">
          <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Odběratel</h2>
          {#if customer}
            <a
              class="font-semibold underline underline-offset-2"
              href={viewHref(profile.slug, "customers") + "?record=" + customer.sourceId}
            >
              {customer.fields.name}
            </a>
            {@render address(customer.fields)}
          {:else}
            <p>Odběratel není vybraný</p>
            {#if editHref}
              <Button href={editHref} variant="link" class="h-auto p-0 underline max-md:h-11">
                Vybrat odběratele
              </Button>
            {/if}
          {/if}
        </section>
        <section>
          <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Termíny</h2>
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 tabular-nums [&>dd]:font-medium [&>dd]:max-sm:text-right [&>dt]:text-muted-foreground"
          >
            <dt>{draft ? "Vystavení" : "Vystaveno"}</dt>
            <dd>{date(invoice.issueDate)}</dd>
            <dt>Splatnost</dt>
            <dd class={isOverdue(invoice, detail.settlement) ? "text-destructive" : ""}>
              {date(invoice.dueDate)}
            </dd>
            {#if supplier.vatStatus === "payer"}
              <dt><abbr title="Datum uskutečnění zdanitelného plnění">DUZP</abbr></dt>
              <dd>{date(invoice.taxDate)}</dd>
            {/if}
          </dl>
        </section>
        <section>
          <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Platební údaje</h2>
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 [&>dd]:font-medium [&>dd]:max-sm:text-right [&>dt]:text-muted-foreground"
          >
            <dt>Způsob</dt>
            <dd>{invoice.paymentMethod === "bank" ? "Převodem" : "Hotově"}</dd>
            {#if invoice.paymentMethod === "bank"}
              <dt>Účet</dt>
              <dd>
                {#if invoiceBankAccount(invoice)}
                  {invoiceBankAccount(invoice)}
                {:else if profile.role === "owner"}
                  <a class="underline underline-offset-2" href={viewHref(profile.slug, "bank")}>
                    Doplnit v nastavení
                  </a>
                {:else}
                  Chybí účet dodavatele
                {/if}
              </dd>
              {#if invoice.variableSymbol}
                <dt><abbr title="Variabilní symbol">VS</abbr></dt>
                <dd>{invoice.variableSymbol}</dd>
              {/if}
            {/if}
            {#if invoice.orderNumber}
              <dt>Objednávka</dt>
              <dd>{invoice.orderNumber}</dd>
            {/if}
          </dl>
        </section>
      </Card.Content>
    </Card.Root>

    <InvoiceBreakdown {invoice} {editHref} />

    {#if invoice.note}
      <Card.Root size="sm">
        <Card.Header><Card.Title><h2>Poznámka na faktuře</h2></Card.Title></Card.Header>
        <Card.Content class="wrap-anywhere whitespace-pre-line">{invoice.note}</Card.Content>
      </Card.Root>
    {/if}
    {#if latest}
      {#key invoice.id}
        <InvoiceEmails {profile} {invoice} {deliveries} refresh={refreshEmails} />
      {/key}
    {/if}
  </div>

  <aside class="grid min-w-0 gap-4 wrap-anywhere max-lg:contents">
    {#if detail.settlement}
      {#key invoice.id}
        <InvoicePayments {invoice} {editable} {payments} settlement={detail.settlement}>
          {#snippet reminder(pending)}
            {#if isOverdue(invoice, detail.settlement)}
              <InvoiceEmailDialog
                reminder
                disabled={pending}
                settlement={detail.settlement}
                {profile}
                {invoice}
                {deliveries}
                historyError={!!emails?.error}
                refresh={refreshEmails}
              />
              {#if reminders[0]?.sentAt}
                <a
                  class="text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  href="#emaily"
                >
                  Poslední upomínka {date(reminders[0].sentAt)} · celkem {reminders.length}
                </a>
              {/if}
            {/if}
          {/snippet}
        </InvoicePayments>
      {/key}
    {/if}
    <Card.Root size="sm">
      <Card.Header><Card.Title><h2>Dodavatel</h2></Card.Title></Card.Header>
      <Card.Content class="space-y-1">
        <p class="font-semibold">{supplier.name}</p>
        {#if supplier.subtitle}<p>{supplier.subtitle}</p>{/if}
        {@render address(supplier)}
        <p class="text-[13px] text-muted-foreground">
          {supplier.vatStatus === "payer"
            ? "Plátce DPH"
            : supplier.vatStatus === "identified"
              ? "Identifikovaná osoba"
              : "Neplátce DPH"}
        </p>
        {#if supplier.registry}<p class="text-[13px] whitespace-pre-line text-muted-foreground">
            {supplier.registry}
          </p>{/if}
      </Card.Content>
    </Card.Root>
    {#if detail.events.length}
      <InvoiceHistory {detail} path={invoiceHref(profile.slug, invoice.id)} />
    {/if}
  </aside>
</div>
