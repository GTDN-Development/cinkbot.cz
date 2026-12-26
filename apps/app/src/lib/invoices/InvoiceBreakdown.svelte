<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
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
  import { money } from "./format.ts";

  type Breakdown = Pick<Invoice, "items" | "totals" | "credit" | "intro"> &
    (Pick<Invoice, "supplier" | "status"> | { payer: boolean });

  let { invoice, editHref }: { invoice: Breakdown; editHref?: string } = $props();

  const compact = new MediaQuery("(width < 48rem)", true);
  const payer = $derived(
    "payer" in invoice ? invoice.payer : invoice.supplier.fields.vatStatus === "payer"
  );
  const amountLabel = $derived(payer ? "Bez DPH" : "Celkem");
  const credit = $derived(invoice.credit);
  const vatGroups = $derived(credit ? creditVatTotals(invoice) : totalsByVatRate(invoice.items));
  // A partial credit has its own exact amounts, independent of the original units.
  const credited = $derived(new Map(credit?.lines.map((line) => [line.id, line.netHalere])));

  function amount(line: InvoiceLine) {
    return money(credit ? -credited.get(line.id)! : calculateLineTotals(line).netHalere);
  }
</script>

{#snippet description(line: InvoiceLine)}
  <p class="font-medium">{line.name || "Položka bez názvu"}</p>
  {#if line.description}
    <p class="mt-0.5 text-[13px] whitespace-pre-line text-muted-foreground">{line.description}</p>
  {/if}
{/snippet}

<Card.Root size="sm" class="min-w-0 gap-0 pb-0">
  <Card.Header class="pb-2">
    <Card.Title><h2>Položky</h2></Card.Title>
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
      {#each invoice.items as line, index (line.id)}
        {#if index > 0}<Item.Separator class="my-0 bg-foreground/15" />{/if}
        <Item.Root
          role="listitem"
          class="min-w-0 flex-col items-stretch gap-2 rounded-none border-none py-3 wrap-anywhere"
        >
          <div>{@render description(line)}</div>
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
          >
            {#if !credit}
              <dt>Množství</dt>
              <dd>{line.quantity.replace(".", ",")} {line.unit}</dd>
              <dt>Cena za jednotku</dt>
              <dd>{money(line.priceHalere)}</dd>
            {/if}
            {#if payer}
              <dt>DPH</dt>
              <dd>{line.vatRate} %</dd>
            {/if}
            <dt>{amountLabel}</dt>
            <dd class="font-semibold">{amount(line)}</dd>
          </dl>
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
            <Table.Cell class="py-3 pl-4">{@render description(line)}</Table.Cell>
            {#if !credit}
              <Table.Cell class="text-right">
                {line.quantity.replace(".", ",")}
                {line.unit}
              </Table.Cell>
              <Table.Cell class="text-right">{money(line.priceHalere)}</Table.Cell>
            {/if}
            {#if payer}<Table.Cell class="text-right">{line.vatRate} %</Table.Cell>{/if}
            <Table.Cell class="pr-4 text-right font-semibold">
              {amount(line)}
            </Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  {/if}
  <Card.Footer class="border-t bg-muted/50 pb-4">
    <dl
      class="grid w-full grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 tabular-nums [&>dd]:text-right [&>dd]:wrap-anywhere [&>dt]:text-muted-foreground"
    >
      {#if payer}
        <dt>Celkem bez DPH</dt>
        <dd>{money(invoice.totals.netHalere)}</dd>
        {#each vatGroups as group}
          <dt>DPH {group.rate} %</dt>
          <dd>{money(group.vatHalere)}</dd>
        {/each}
      {/if}
      <dt>
        {credit
          ? "Celkem na dokladu"
          : "status" in invoice && invoice.status === "issued"
            ? "Celkem na faktuře"
            : "Celkem"}
      </dt>
      <dd class="text-xl font-semibold tracking-tight">{money(invoice.totals.grossHalere)}</dd>
    </dl>
  </Card.Footer>
</Card.Root>
