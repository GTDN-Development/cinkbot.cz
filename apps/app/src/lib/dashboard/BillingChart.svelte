<script lang="ts">
  import ChartTable from "./ChartTable.svelte";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import * as Table from "@cinkbot/ui/table";
  import { amount } from "./format.ts";

  let {
    rows,
    label,
    invoicedOnly = false,
  }: {
    rows: { period: string; invoicedHalere: string; receivedHalere?: string }[];
    label: string;
    invoicedOnly?: boolean;
  } = $props();
  let chart = $state.raw<Promise<typeof import("./Bars.svelte")>>();

  // Keep the table in the HTML. On long mobile pages the chart library is
  // only useful once the user approaches the plot.
  function loadChart(element: HTMLElement) {
    if (!("IntersectionObserver" in window)) {
      chart = import("./Bars.svelte");
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        chart = import("./Bars.svelte");
      },
      { rootMargin: "240px 0px" }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }
</script>

<div
  {@attach loadChart}
  class={["min-w-0 noscript:hidden", invoicedOnly ? "h-40 sm:h-52" : "h-52 sm:h-60"]}
>
  {#if chart}
    {#await chart}
      <Skeleton
        role="status"
        aria-label="Načítám graf…"
        class="size-full motion-reduce:animate-none"
      />
    {:then component}
      <component.default {rows} {invoicedOnly} />
    {:catch}
      <p class="text-muted-foreground">Graf se nepodařilo načíst. Částky najdete v tabulce níže.</p>
    {/await}
  {/if}
</div>
<ChartTable>
  <Table.Root aria-label={label} class="mt-3 tabular-nums max-sm:text-xs">
    <Table.Header>
      <Table.Row>
        <Table.Head class="pl-0">Období</Table.Head>
        <Table.Head class="text-right">Vyfakturováno</Table.Head>
        {#if !invoicedOnly}<Table.Head class="pr-0 text-right">Přijaté úhrady</Table.Head>{/if}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each rows as row (row.period)}
        <Table.Row>
          <Table.Cell class="pl-0 font-medium">{row.period}</Table.Cell>
          <Table.Cell class="text-right">{amount(row.invoicedHalere)}</Table.Cell>
          {#if !invoicedOnly}<Table.Cell class="pr-0 text-right">
              {amount(row.receivedHalere ?? "0")}
            </Table.Cell>{/if}
        </Table.Row>
      {/each}
    </Table.Body>
  </Table.Root>
</ChartTable>
