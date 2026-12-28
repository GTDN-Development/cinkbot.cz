<script lang="ts">
  import { invalidate } from "$app/navigation";
  import { refreshOnReuse } from "../refresh.svelte.ts";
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
    Tags,
    Trash2,
  } from "@lucide/svelte";
  import {
    creditTitle,
    hasNegativeLines,
    invoiceBankAccount,
    type InvoicePayment,
    type InvoiceDetail as Detail,
  } from "@cinkbot/core/invoice";
  import type { InvoiceDelivery } from "@cinkbot/core/invoice-email";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { getInvoiceEmails } from "../invoices.remote.ts";
  import { customerHref, invoiceHref, recurringHref, viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { date, money } from "./format.ts";
  import { watchDelivery } from "./delivery-refresh.svelte.ts";
  import CreditDialog from "./CreditDialog.svelte";
  import InvoiceTags from "./InvoiceTags.svelte";
  import InvoiceTagPicker from "./InvoiceTagPicker.svelte";
  import InvoiceHistory from "./InvoiceHistory.svelte";
  import InvoiceLock from "./InvoiceLock.svelte";
  import InvoiceNotes from "./InvoiceNotes.svelte";
  import InvoiceEmailDialog from "./InvoiceEmailDialog.svelte";
  import InvoiceEmails, { emailStatus, isPending } from "./InvoiceEmails.svelte";
  import InvoiceBreakdown from "./InvoiceBreakdown.svelte";
  import InvoicePayments from "./InvoicePayments.svelte";
  import InvoiceStatus, { isOverdue } from "./InvoiceStatus.svelte";

  let {
    list,
    fromCustomer,
    profile,
    detail,
    payments,
    onprint,
    ondelete,
    printing,
    problem,
  }: {
    list: string;
    fromCustomer: boolean;
    profile: WorkspaceData["profile"];
    detail: Detail;
    payments: InvoicePayment[];
    onprint: () => void;
    ondelete: () => void;
    printing: boolean;
    problem?: string;
  } = $props();

  type Party = NonNullable<Detail["invoice"]["customer"]>["fields"];

  const invoice = $derived(detail.invoice);
  const credit = $derived(invoice.credit);
  const draft = $derived(invoice.status === "draft");
  const supplier = $derived(invoice.supplier.fields);
  const customer = $derived(invoice.customer);
  let tagging = $state<{ id: string; anchor: HTMLElement }>();
  const editable = $derived(profile.role !== "accountant");
  const editHref = $derived(
    editable && !detail.lockedAt && !credit && !detail.settlement?.creditedHalere
      ? invoiceHref(profile.slug, invoice.id, "edit")
      : undefined
  );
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

  refreshOnReuse(() => emails);

  watchDelivery(
    () => deliveries.find(isPending)?.id,
    () => !!emails?.loading,
    refreshEmails
  );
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
    href={list}
    class="mb-1 -ml-2 text-muted-foreground max-md:h-11"
    size="sm"
    variant="ghost"
  >
    <ArrowLeft />{fromCustomer ? "Faktury kontaktu" : "Faktury"}
  </Button>
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere max-sm:basis-full">
          {draft
            ? "Koncept faktury"
            : (credit ? creditTitle(invoice) : "Faktura") + " " + invoice.number}
        </h1>
        <InvoiceStatus {invoice} settlement={detail.settlement} />
        {#if !draft}
          {#key invoice.id}
            <InvoiceLock {detail} canLock={profile.role !== "clerk"} />
          {/key}
        {/if}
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
        {#if invoice.importedFrom}
          vystaveno <time datetime={invoice.issueDate}>{date(invoice.issueDate)}</time>
          · Import z {invoice.importedFrom.source} · ID {invoice.importedFrom.externalId}
        {:else if invoice.issuedAt}
          vystaveno <time datetime={invoice.issuedAt}>
            {timestamp.format(new Date(invoice.issuedAt))}
          </time>
        {:else}
          uloženo <time datetime={invoice.updatedAt}>
            {timestamp.format(new Date(invoice.updatedAt))}
          </time>
        {/if}
      </p>
      {#if !draft && editable && !credit && hasNegativeLines(invoice)}
        <p class="mt-1 text-sm text-muted-foreground">
          K faktuře se zápornou položkou zatím nelze vystavit dobropis ani ji stornovat.
        </p>
      {/if}
      {#if detail.recurring}
        <p class="mt-1 text-sm wrap-anywhere text-muted-foreground">
          Pravidelná faktura ·
          {#if detail.recurring.deleted}
            {detail.recurring.name} (smazaná šablona)
          {:else}
            <a
              class="underline underline-offset-2 hover:text-foreground"
              href={recurringHref(profile.slug, detail.recurring.id)}
            >
              {detail.recurring.name}
            </a>
          {/if}
        </p>
      {/if}
      {#if detail.tags.length || editable}
        <div class="mt-1 flex flex-wrap items-center gap-1.5">
          <InvoiceTags tags={detail.tags} />
          {#if editable}
            <Button
              variant="ghost"
              size="sm"
              title={detail.tags.length ? "Upravit štítky" : "Přidat štítek"}
              class={[
                "text-muted-foreground max-md:h-11 noscript:hidden",
                detail.tags.length ? "max-sm:w-11 max-sm:px-0" : "-ml-2",
              ]}
              onclick={(e) =>
                (tagging = tagging ? undefined : { id: invoice.id, anchor: e.currentTarget })}
              aria-haspopup="dialog"
              aria-expanded={tagging?.id === invoice.id}
            >
              <Tags />{#if detail.tags.length}
                <span class="max-sm:sr-only">Upravit štítky</span>
              {:else}
                Přidat štítek
              {/if}
            </Button>
            {#if tagging?.id === invoice.id}
              <InvoiceTagPicker
                anchor={tagging.anchor}
                organizationId={invoice.organizationId}
                targets={[{ id: invoice.id, number: invoice.number, tags: detail.tags }]}
                refresh={() => invalidate("app:invoice", true)}
                onclose={() => (tagging = undefined)}
              />
            {/if}
          {/if}
        </div>
      {/if}
    </div>
    <div
      class={[
        "flex flex-wrap items-center gap-2 max-sm:w-full",
        !draft && editable && "max-sm:grid max-sm:grid-cols-2",
      ]}
      aria-busy={printing}
    >
      {#if !draft && editable && !credit}
        <div class="col-span-full grid auto-cols-fr grid-flow-col gap-2 sm:contents">
          {#if editHref}
            <Button href={editHref} variant="outline" class="max-md:h-11 max-sm:px-1">
              <Pencil class="max-[26rem]:hidden" />Upravit
            </Button>
          {/if}
          <Button
            href={invoiceHref(profile.slug, invoice.id, "copy")}
            variant="outline"
            class="max-md:h-11 max-sm:px-1"
          >
            <Copy class="max-[26rem]:hidden" />Duplikovat
          </Button>
          {#if detail.settlement && detail.creditable?.some((line) => line.netHalere > 0)}
            {#key invoice.id}
              <CreditDialog
                slug={profile.slug}
                {invoice}
                settlement={detail.settlement}
                remaining={detail.creditable}
              />
            {/key}
          {/if}
        </div>
      {/if}
      <Button
        variant={draft || editable ? "outline" : "default"}
        class="max-md:h-11 max-sm:flex-1 noscript:hidden"
        onclick={onprint}
        aria-busy={printing}
        disabled={printing}
      >
        {#if printing}
          <LoaderCircle class="animate-spin motion-reduce:animate-none" />
        {:else if draft}
          <Eye />
        {:else}
          <Download />
        {/if}
        {draft ? "Náhled PDF" : "Stáhnout PDF"}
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
                disabled={printing}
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
      {:else if editable}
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
    </div>
  </div>
  <div role="status" class="empty:hidden">
    {#if latest}
      <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <a
          href="#emaily"
          class={[
            "inline-flex items-center gap-1.5 underline underline-offset-2 hover:text-foreground max-md:min-h-11",
            latest.status === "failed" || latest.status === "unknown" || latest.status === "bounced"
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
          <Mail class="size-3.5" />E-mailem z Cinkbotu zatím neodesláno.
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
  {#if printing}
    <p role="status" class="mt-2 text-sm text-muted-foreground sm:text-right">Připravuji PDF…</p>
  {:else if problem}
    <p role="alert" class="text-destructive mt-2 text-sm sm:text-right">{problem}</p>
  {/if}
</header>

<div
  class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem]"
>
  <div class="grid min-w-0 gap-4">
    {#if detail.credits?.length}
      <Card.Root size="sm" class="min-w-0 gap-2">
        <Card.Header>
          <Card.Title>
            <h2>{supplier.vatStatus === "payer" ? "Dobropisy" : "Storno faktury"}</h2>
          </Card.Title>
        </Card.Header>
        <Card.Content class="min-w-0 wrap-anywhere">
          <ul class="divide-y">
            {#each detail.credits as note (note.id)}
              <li
                class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2 first:pt-0"
              >
                <p>
                  <a
                    class="font-semibold underline underline-offset-2"
                    href={invoiceHref(profile.slug, note.id)}
                  >
                    {creditTitle(invoice)}
                    {note.number}
                  </a>
                  <span class="text-[13px] text-muted-foreground"> · {date(note.issueDate)}</span>
                </p>
                <span class="font-semibold tabular-nums">{money(note.grossHalere)}</span>
                <p class="col-span-2 whitespace-pre-line">{note.reason}</p>
              </li>
            {/each}
          </ul>
          {#if editable}
            <p class="text-[13px] text-muted-foreground">
              Fakturu s navázaným dokladem už nelze upravit.
            </p>
          {/if}
        </Card.Content>
      </Card.Root>
    {/if}
    <Card.Root size="sm">
      <Card.Content class="grid gap-4 wrap-anywhere sm:grid-cols-[1.25fr_1fr_1fr]">
        <section class="space-y-1">
          <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Odběratel</h2>
          {#if customer}
            <a
              class="font-semibold underline underline-offset-2 max-md:relative max-md:inline-block max-md:max-w-full max-md:after:absolute max-md:after:-inset-2.5"
              href={customerHref(profile.slug, customer.sourceId)}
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
            {#if !credit}
              <dt>Splatnost</dt>
              <dd class={isOverdue(invoice, detail.settlement) ? "text-destructive" : ""}>
                {date(invoice.dueDate)}
              </dd>
            {/if}
            {#if supplier.vatStatus === "payer"}
              <dt>
                <abbr title="Datum uskutečnění zdanitelného plnění">DUZP</abbr>{credit
                  ? " opravy"
                  : ""}
              </dt>
              <dd>{date(invoice.taxDate)}</dd>
            {/if}
          </dl>
        </section>
        {#if credit}
          <section>
            <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Původní faktura</h2>
            <a
              href={invoiceHref(profile.slug, credit.originalId)}
              class="font-semibold underline underline-offset-2"
            >
              Faktura {credit.originalNumber}
            </a>
            <p class="mt-1 text-[13px] text-muted-foreground">
              Tento doklad snižuje částku faktury o {money(-invoice.totals.grossHalere)}. Úhrady a
              vratky najdete u původní faktury.
            </p>
          </section>
          <section class="border-t pt-3 sm:col-span-3">
            <h2 class="mb-1 text-[13px] font-medium text-muted-foreground">Důvod opravy</h2>
            <p class="whitespace-pre-line">{credit.reason}</p>
          </section>
        {:else}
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
        {/if}
      </Card.Content>
    </Card.Root>

    <InvoiceBreakdown {invoice} {editHref} />

    {#if invoice.note}
      <Card.Root size="sm">
        <Card.Header><Card.Title><h2>Poznámka na faktuře</h2></Card.Title></Card.Header>
        <Card.Content class="wrap-anywhere whitespace-pre-line">{invoice.note}</Card.Content>
      </Card.Root>
    {/if}
    {#if !draft}
      {#key invoice.id}
        <InvoiceNotes {invoice} />
      {/key}
    {/if}
    {#if latest}
      {#key invoice.id}
        <InvoiceEmails
          {profile}
          {invoice}
          creditVersion={detail.credits?.length ?? 0}
          {deliveries}
          refresh={refreshEmails}
        />
      {/key}
    {/if}
  </div>

  <aside class="grid min-w-0 gap-4 wrap-anywhere max-lg:contents">
    {#if detail.settlement && !credit}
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
        {#if profile.role === "owner" && invoice.number && editHref}
          <a
            href={viewHref(profile.slug, "supplier") + "#opravit=" + invoice.id}
            class="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:min-h-11 noscript:hidden"
          >
            <Pencil class="size-3.5" />Opravit údaje dodavatele
          </a>
        {/if}
      </Card.Content>
    </Card.Root>
    {#if detail.events.length}
      <InvoiceHistory {detail} path={invoiceHref(profile.slug, invoice.id)} />
    {/if}
  </aside>
</div>
