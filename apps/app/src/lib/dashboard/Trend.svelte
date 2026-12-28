<script lang="ts">
  import { ChartColumn } from "@lucide/svelte";
  import { rangeLabel } from "./report.ts";
  import type { Overview } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import BillingChart from "./BillingChart.svelte";
  import * as Tabs from "@cinkbot/ui/tabs";
  import { amount, count, documents, months, payments, sum } from "./format.ts";

  let {
    data,
    quarters,
    onquarters,
  }: { data: Overview; quarters: boolean; onquarters: (value: boolean) => void } = $props();
  const range = $derived(rangeLabel(data.period, data.today));
  const annual = $derived(data.period === "year" || data.period === "previousYear");
  const tabs = [
    { id: "months", label: "Měsíce" },
    { id: "quarters", label: "Čtvrtletí" },
  ];
  const interval = $derived(
    data.rows[0]?.period.length === 4
      ? "Roky"
      : data.rows[0]?.period.length === 10
        ? "Dny"
        : "Měsíce"
  );
  const period = $derived(annual ? (quarters ? "quarters" : "months") : "range");
  const rows = $derived.by(() => {
    if (period === "quarters")
      return Array.from({ length: Math.ceil(data.rows.length / 3) }, (_, i) => ({
        period: i + 1 + ". čtvrtletí",
        ...sum(data.rows.slice(i * 3, i * 3 + 3)),
      }));
    return data.rows.map((row) => {
      const key = row.period;
      if (key.length === 4) return row;
      const month = Number(key.slice(5, 7));
      const label =
        key.length === 10
          ? Number(key.slice(8)) + ". " + month + "."
          : months[month - 1] + (data.period === "rollingYear" ? " " + key.slice(0, 4) : "");
      return { ...row, period: label };
    });
  });
  const total = $derived(sum(rows));
  const legend = $derived([
    {
      label: "Vyfakturováno",
      color: "bg-chart-1",
      value: total.invoicedHalere,
      count: documents(total.invoiceCount),
    },
    {
      label: "Přijaté úhrady",
      color: "bg-chart-2",
      value: total.receivedHalere,
      count:
        payments(total.paymentCount - data.refundCount) +
        (data.refundCount ? " · " + count(data.refundCount, "vratka", "vratky", "vratek") : ""),
    },
  ]);
  const hasActivity = $derived(total.invoiceCount > 0 || total.paymentCount > 0);
</script>

{#snippet chart(label: string)}
  <dl class="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:gap-x-8">
    {#each legend as series}
      <div class="min-w-0 wrap-anywhere">
        <dt class="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <span class={["size-2.5 rounded-xs", series.color]}></span>{series.label}
        </dt>
        <dd class="mt-1 flex flex-col flex-wrap items-baseline gap-x-2 sm:flex-row">
          <strong
            class="text-lg font-semibold tracking-tight tabular-nums max-[23rem]:text-[15px] sm:text-2xl"
          >
            {amount(series.value)}
          </strong>
          <span class="text-[13px] text-muted-foreground">{series.count}</span>
        </dd>
      </div>
    {/each}
  </dl>

  {#if hasActivity}
    <BillingChart {rows} label={label + " · " + range} />
  {:else}
    <div
      class="grid min-h-44 content-center justify-items-center gap-2 text-center text-muted-foreground"
    >
      <ChartColumn class="size-6" />
      <p>V tomto období zatím nejsou žádné vystavené faktury ani úhrady.</p>
    </div>
  {/if}
{/snippet}

<Card.Root
  size="sm"
  role="region"
  aria-labelledby="trend-title"
  class="min-w-0 sm:[--card-spacing:--spacing(5)]!"
>
  <Tabs.Root
    value={period}
    onValueChange={(v) => {
      if (annual) onquarters(v === "quarters");
    }}
    class="min-w-0 gap-4"
  >
    <Card.Header class="flex flex-wrap items-center justify-between gap-3">
      <Card.Title>
        <h2 id="trend-title" class="text-base font-semibold">
          Fakturace a úhrady <span
            class="block text-[13px] font-normal text-muted-foreground sm:inline-block sm:text-sm"
          >
            <span class="max-sm:hidden">· </span>{range}
          </span>
        </h2>
      </Card.Title>
      {#if annual}<Tabs.List aria-label="Členění grafu" class="max-sm:h-11! max-sm:w-full">
          {#each tabs as tab}
            <Tabs.Trigger value={tab.id}>{tab.label}</Tabs.Trigger>
          {/each}
        </Tabs.List>{/if}
    </Card.Header>
    <Card.Content class="min-w-0">
      {#if annual}
        {#each tabs as tab}
          <Tabs.Content value={tab.id} class="grid min-w-0 gap-5">
            {#if period === tab.id}{@render chart(tab.label)}{/if}
          </Tabs.Content>
        {/each}
      {:else}
        {#key data.period}
          <div class="grid min-w-0 gap-5">{@render chart(interval)}</div>
        {/key}
      {/if}
    </Card.Content>
  </Tabs.Root>
</Card.Root>
