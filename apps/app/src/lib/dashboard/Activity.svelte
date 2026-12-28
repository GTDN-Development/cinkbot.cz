<script lang="ts">
  import { ChartPie, ChevronRight, CircleAlert, FileMinus2, FileText } from "@lucide/svelte";
  import type { Overview, DashboardInvoice } from "@cinkbot/core/dashboard";
  import Trend from "./Trend.svelte";
  import Customers from "./Customers.svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { amount, invoices as invoiceCount } from "./format.ts";
  import { date, money } from "../invoices/format.ts";
  import InvoiceQuickActions from "../invoices/InvoiceQuickActions.svelte";
  import { customerHref, invoiceHref, viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";

  let {
    profile,
    data,
    quarters,
    onquarters,
    refresh,
  }: {
    profile: WorkspaceData["profile"];
    data: Overview;
    quarters: boolean;
    refresh: () => Promise<void>;
    onquarters: (value: boolean) => void;
  } = $props();
  let quickActions = $state<InvoiceQuickActions>();

  const editable = $derived(profile.role === "owner" || profile.role === "clerk");
  const invoices = $derived(viewHref(profile.slug, "invoices"));
  const customers = $derived(viewHref(profile.slug, "customers"));
  const relative = new Intl.RelativeTimeFormat("cs-CZ", { numeric: "auto" });

  function relativeDay(value: string) {
    // Both dates are calendar days in Prague. Compare at UTC midnight to ignore clock changes.
    return relative.format((Date.parse(value) - Date.parse(data.today)) / 86_400_000, "day");
  }
</script>

{#snippet more(href: string, label: string)}
  <Card.Footer>
    <Button {href} variant="link" size="sm" class="h-auto px-0 max-md:min-h-11">
      {label}<ChevronRight />
    </Button>
  </Card.Footer>
{/snippet}

{#snippet invoiceLink(invoice: DashboardInvoice, due: boolean)}
  <a
    href={invoiceHref(profile.slug, invoice.id)}
    class="group focus-visible:outline-ring flex min-w-0 items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
  >
    {#if !due}
      <span
        class="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
      >
        {#if invoice.grossHalere < 0}
          <FileMinus2 class="size-3.5" />
        {:else}
          <FileText class="size-3.5" />
        {/if}
      </span>
    {/if}
    <span class="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
      <span class="flex flex-wrap items-baseline justify-between gap-x-2">
        <span class="min-w-0 flex-1 basis-24 font-medium group-hover:underline">
          {invoice.customerName}
        </span>
        <span class="font-semibold tabular-nums">
          {#if due && invoice.outstandingHalere < invoice.grossHalere}
            <span class="text-xs font-normal text-muted-foreground">Zbývá</span>
          {/if}
          {money(due ? invoice.outstandingHalere : invoice.grossHalere)}
        </span>
      </span>
      <span class="text-xs text-muted-foreground">
        {invoice.grossHalere < 0 ? "Opravný doklad " : ""}{invoice.number} ·
        {#if due}
          splatnost <time datetime={invoice.dueDate}>{date(invoice.dueDate)}</time> · {relativeDay(
            invoice.dueDate
          )}
        {:else}
          vystaveno <time datetime={invoice.issueDate}>{date(invoice.issueDate)}</time>
        {/if}
      </span>
    </span>
  </a>
{/snippet}

{#if data.overpayments}
  {@const refunds = data.overpayments}
  <Card.Root size="sm" role="region" aria-labelledby="refund-title" class="min-w-0 gap-2">
    <Card.Header>
      <Card.Title>
        <h2 id="refund-title" class="text-base font-semibold">Přeplatky k vrácení</h2>
      </Card.Title>
      <Card.Description>
        {amount(refunds.amountHalere)} · {invoiceCount(refunds.count)}
        {#if refunds.count > refunds.items.length}
          · Zobrazeny 4 nejstarší faktury
        {/if}
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <ul class="divide-y border-t">
        {#each refunds.items as invoice (invoice.id)}
          <li class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-1">
            <a
              href={invoiceHref(profile.slug, invoice.id)}
              class="group focus-visible:outline-ring flex min-w-0 flex-1 basis-52 flex-wrap items-baseline justify-between gap-x-2 rounded-sm font-medium wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span class="group-hover:underline">
                {invoice.customerName}
                <span class="text-sm text-muted-foreground">· {invoice.number}</span>
              </span>
              <span class="font-semibold tabular-nums">{money(invoice.overpaidHalere)}</span>
            </a>
            {#if editable}
              <Button
                variant="outline"
                size="sm"
                class="max-md:h-11 noscript:hidden"
                aria-label={"Zapsat vratku k faktuře " + invoice.number}
                onclick={(event) => quickActions?.show("refund", invoice.id, event.currentTarget)}
              >
                Zapsat vratku
              </Button>
            {/if}
          </li>
        {/each}
      </ul>
    </Card.Content>
  </Card.Root>
{/if}

<div class="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
  <div class="grid min-w-0 gap-4">
    <Card.Root size="sm" role="region" aria-labelledby="due-title" class="min-w-0 gap-2">
      <Card.Header>
        <Card.Title>
          <h2 id="due-title" tabindex="-1" class="text-base font-semibold">Splatnosti</h2>
        </Card.Title>
      </Card.Header>
      <Card.Content>
        {#if data.due.length}
          <ul class="divide-y border-t">
            {#each data.due as invoice (invoice.id)}
              {@const overdue = invoice.dueDate < data.today}
              {@const partial = invoice.paidHalere > 0}
              <li class="grid gap-2 py-3 last:pb-1">
                {@render invoiceLink(invoice, true)}
                {#if invoice.outstandingHalere > 0 && (editable || overdue || partial)}
                  <div class="flex flex-wrap items-center gap-2">
                    {#if overdue}
                      <Badge variant="destructive">
                        <CircleAlert data-icon="inline-start" />Po splatnosti
                      </Badge>
                    {/if}
                    {#if partial}
                      <Badge variant="secondary">
                        <ChartPie data-icon="inline-start" />Část uhrazena
                      </Badge>
                    {/if}
                    {#if editable}
                      <div
                        class={[
                          "flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:justify-end",
                          overdue ? "basis-full" : "max-sm:flex-1",
                        ]}
                      >
                        <Button
                          size="sm"
                          variant="outline"
                          class="max-md:h-11 noscript:hidden"
                          onclick={(event) =>
                            quickActions?.show("payment", invoice.id, event.currentTarget)}
                          aria-label={"Zapsat úhradu faktury " + invoice.number}
                        >
                          Zapsat úhradu
                        </Button>
                        {#if overdue}
                          <Button
                            size="sm"
                            variant="link"
                            class="px-0 max-md:h-11 noscript:hidden"
                            onclick={(event) =>
                              quickActions?.show("reminder", invoice.id, event.currentTarget)}
                            aria-label={"Poslat upomínku k faktuře " + invoice.number}
                          >
                            Poslat upomínku
                          </Button>
                        {/if}
                      </div>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {:else}
          <p class="text-muted-foreground">Žádná faktura nečeká na úhradu.</p>
        {/if}
      </Card.Content>
      {@render more(invoices + "?status=unpaid", "Všechny neuhrazené")}
    </Card.Root>

    <Card.Root size="sm" role="region" aria-labelledby="recent-title" class="min-w-0 gap-2">
      <Card.Header>
        <Card.Title>
          <h2 id="recent-title" class="text-base font-semibold">Poslední faktury</h2>
        </Card.Title>
      </Card.Header>
      <Card.Content>
        {#if data.recent.length}
          <ul class="divide-y border-t">
            {#each data.recent as invoice (invoice.id)}
              <li class="py-3 last:pb-1">{@render invoiceLink(invoice, false)}</li>
            {/each}
          </ul>
        {:else}
          <p class="text-muted-foreground">Zatím tu nejsou žádné vystavené faktury.</p>
        {/if}
      </Card.Content>
      {@render more(invoices, "Všechny faktury")}
    </Card.Root>
  </div>
  <div class="grid min-w-0 gap-4">
    <Trend {data} {quarters} {onquarters} />
    <div class="grid min-w-0 items-start gap-4 sm:grid-cols-2">
      <Customers {data} slug={profile.slug} />
      <Card.Root size="sm" role="region" aria-labelledby="inactive-title" class="min-w-0 gap-2">
        <Card.Header>
          <Card.Title>
            <h2 id="inactive-title" class="text-base font-semibold">Dlouho bez faktury</h2>
          </Card.Title>
          {#if data.inactiveCustomers.length}
            <Card.Description class="text-xs">
              Kontakty bez faktury déle než 60 dní
            </Card.Description>
          {/if}
        </Card.Header>
        <Card.Content>
          {#if data.inactiveCustomers.length}
            <ul class="divide-y border-t">
              {#each data.inactiveCustomers as customer (customer.id)}
                <li class="flex items-center justify-between gap-3 py-3 last:pb-1">
                  <a
                    href={customerHref(profile.slug, customer.id)}
                    class="group focus-visible:outline-ring grid min-w-0 gap-0.5 rounded-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <span class="font-medium group-hover:underline">{customer.name}</span>
                    <span class="text-xs text-muted-foreground">
                      Naposledy <time datetime={customer.lastIssueDate}>
                        {date(customer.lastIssueDate)}
                      </time>
                      · {relativeDay(customer.lastIssueDate)}
                    </span>
                  </a>
                  {#if editable}
                    <Button
                      size="sm"
                      variant="outline"
                      class="max-md:h-11"
                      href={invoiceHref(profile.slug, "nova") + "?customer=" + customer.id}
                      aria-label={"Vystavit fakturu pro " + customer.name}
                    >
                      Vystavit
                    </Button>
                  {/if}
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-muted-foreground">
              Tady se zobrazí kontakty, kterým jste přes 60 dní nefakturovali.
            </p>
          {/if}
        </Card.Content>
        {@render more(customers, "Všechny kontakty")}
      </Card.Root>
    </div>
  </div>
</div>
{#if editable}
  <InvoiceQuickActions
    bind:this={quickActions}
    {profile}
    {refresh}
    fallback={() => document.getElementById("due-title")}
  />
{/if}
