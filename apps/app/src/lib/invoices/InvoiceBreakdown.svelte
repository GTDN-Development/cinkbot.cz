<script lang="ts">
  import { compactLayout } from "../workspace.ts";
  import {
    totalsByVatRate,
    calculateLineTotals,
    creditVatTotals,
    type Invoice,
    type InvoiceLine,
  } from "@cinkbot/core/invoice";
  import * as Card from "@cinkbot/ui/card";
  import { Button } from "@cinkbot/ui/button";
  import * as Item from "@cinkbot/ui/item";
  import * as Table from "@cinkbot/ui/table";
  import { money, wrapAmount } from "./format.ts";
  import AmountRow from "./AmountRow.svelte";

  type Breakdown = Pick<Invoice, "items" | "totals" | "credit" | "intro"> &
    (Pick<Invoice, "supplier" | "status"> | { payer: boolean });

  let { invoice, editHref }: { invoice: Breakdown; editHref?: string } = $props();

  const compact = compactLayout("(width < 48rem)");
  const payer = $derived(
    "payer" in invoice ? invoice.payer : invoice.supplier.fields.vatStatus === "payer"
  );
  const amountLabel = $derived(payer ? "Bez DPH" : "Celkem");
  const credit = $derived(invoice.credit);
  const vatGroups = $derived(credit ? creditVatTotals(invoice) : totalsByVatRate(invoice.items));
  // A partial credit has its own exact amounts, independent of the original units.
  const credited = $derived(new Map(credit?.lines.map((line) => [line.id, line.netHalere])));

  function amount(line: InvoiceLine) {
    return wrapAmount(
      money(credit ? -credited.get(line.id)! : calculateLineTotals(line).netHalere)
    );
  }
</script>

{#snippet description(line: InvoiceLine)}
  {#if line.description}
    <p class="text-[13px] whitespace-pre-line text-muted-foreground">{line.description}</p>
  {/if}
{/snippet}

<Card.Root size="sm" class="min-w-0 gap-0 pb-0">
  <Card.Header class="flex items-baseline justify-between gap-2 pb-2">
    <Card.Title><h2>Položky</h2></Card.Title>
    {#if compact.current && payer && invoice.items.length}
      <span class="text-[13px] text-muted-foreground">Částky bez DPH</span>
    {/if}
  </Card.Header>
  {#if invoice.intro}
    <Card.Content class="pb-3 wrap-anywhere whitespace-pre-line">{invoice.intro}</Card.Content>
  {/if}
  {#if !invoice.items.length}
    <Card.Content class="flex flex-wrap items-center gap-x-3 pb-4 text-muted-foreground">
      Koncept zatím nemá žádné položky.
      {#if editHref}
        <Button href={editHref} variant="link" class="h-auto p-0 underline max-md:h-11">
          Přidat položku
        </Button>
      {/if}
    </Card.Content>
  {:else if compact.current}
    <Item.Group class="gap-0" aria-label="Položky faktury">
      {#each invoice.items as line (line.id)}
        <Item.Root
          role="listitem"
          class="min-w-0 flex-col flex-nowrap items-stretch gap-1 rounded-none border-0 border-foreground/15 py-3 wrap-anywhere not-first:border-t"
        >
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p class="min-w-0 grow basis-28 font-medium">{line.name || "Položka bez názvu"}</p>
            <p class="ml-auto max-w-full text-right font-semibold tabular-nums">
              <span class="sr-only">{amountLabel}</span>
              {amount(line)}
            </p>
          </div>
          {#if !credit || payer}
            <p
              class="flex flex-wrap items-baseline gap-x-1 text-[13px] text-muted-foreground tabular-nums"
            >
              {#if !credit}
                <span>
                  <span class="sr-only">Množství</span>
                  {line.quantity.replace(".", ",")}
                  {line.unit}
                </span>
                <span>
                  <span aria-hidden="true">×</span>
                  <span class="sr-only">Cena za jednotku</span>
                  {wrapAmount(money(line.priceHalere))}
                </span>
              {/if}
              {#if payer}<span class="ml-auto">DPH {line.vatRate} %</span>{/if}
            </p>
          {/if}
          {@render description(line)}
        </Item.Root>
      {/each}
    </Item.Group>
  {:else}
    <Table.Root aria-label="Položky faktury" class="table-fixed">
      <Table.Header>
        <Table.Row class="hover:bg-transparent">
          <Table.Head scope="col" class="pl-4">Popis</Table.Head>
          {#if !credit}
            <Table.Head scope="col" class="w-[16%] text-right">Množství</Table.Head>
            <Table.Head scope="col" class="w-[18%] text-right">Cena za j.</Table.Head>
          {/if}
          {#if payer}<Table.Head scope="col" class="w-[11%] text-right">DPH</Table.Head>{/if}
          <Table.Head scope="col" class="w-[20%] pr-4 text-right">{amountLabel}</Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each invoice.items as line (line.id)}
          <Table.Row
            class="tabular-nums hover:bg-transparent [&>td]:wrap-anywhere [&>td]:whitespace-normal"
          >
            <Table.Cell class="space-y-0.5 py-3 pl-4">
              <p class="font-medium">{line.name || "Položka bez názvu"}</p>
              {@render description(line)}
            </Table.Cell>
            {#if !credit}
              <Table.Cell class="text-right">
                {line.quantity.replace(".", ",")}
                {line.unit}
              </Table.Cell>
              <Table.Cell class="text-right text-balance">
                {wrapAmount(money(line.priceHalere))}
              </Table.Cell>
            {/if}
            {#if payer}<Table.Cell class="text-right">{line.vatRate} %</Table.Cell>{/if}
            <Table.Cell class="pr-4 text-right font-semibold text-balance">
              {amount(line)}
            </Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  {/if}
  <Card.Footer class="border-t bg-muted/50 pb-4">
    <dl class="grid w-full min-w-0 gap-1">
      {#if payer}
        <AmountRow label="Celkem bez DPH" halere={invoice.totals.netHalere} />
        {#each vatGroups as group}
          <AmountRow label={"DPH " + group.rate + " %"} halere={group.vatHalere} />
        {/each}
      {/if}
      <AmountRow
        label={credit
          ? "Celkem na dokladu"
          : "status" in invoice && invoice.status === "issued"
            ? "Celkem na faktuře"
            : "Celkem"}
        halere={invoice.totals.grossHalere}
        total
      />
    </dl>
  </Card.Footer>
</Card.Root>
