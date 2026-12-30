<script lang="ts">
  import { ChartColumn } from "@lucide/svelte";
  import { rangeLabel } from "./report.ts";
  import type { Overview } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import BillingChart from "./BillingChart.svelte";
  import * as Tabs from "@cinkbot/ui/tabs";
  import { months, sum } from "./format.ts";
  import SummaryAmount from "./SummaryAmount.svelte";

  let {
    data,
    quarters,
    onquarters,
  }: { data: Overview; quarters: boolean; onquarters: (value: boolean) => void } = $props();
  const range = $derived(rangeLabel(data));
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
          : months[month - 1] +
            (data.period === "rollingYear" || data.period === "custom"
              ? " " + key.slice(0, 4)
              : "");
      return { ...row, period: label };
    });
  });
  const total = $derived(data.totals);
  const legend = $derived([
    {
      label: "Vyfakturováno",
      color: "bg-chart-1",
      value: total.grossHalere,
    },
    {
      label: "Přijaté úhrady",
      color: "bg-chart-2",
      value: total.paidHalere,
    },
  ]);
  const hasActivity = $derived(total.count > 0 || total.paymentCount > 0 || total.refundCount > 0);
</script>

{#snippet chart(label: string)}
  <dl class="grid grid-cols-2 gap-3 lg:flex lg:flex-wrap lg:gap-x-6">
    {#each legend as series}
      <div class="min-w-0 wrap-anywhere max-lg:@container">
        <dt class="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <span class={["size-2.5 rounded-xs", series.color]}></span>{series.label}
        </dt>
        <dd class="mt-1 lg:sr-only">
          <strong><SummaryAmount halere={series.value} /></strong>
        </dd>
      </div>
    {/each}
  </dl>

  <BillingChart {rows} label={label + " · " + range} />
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
      <Card.Title class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 id="trend-title" class="text-base font-semibold">Fakturace a úhrady</h2>
        <p class="text-[13px] font-normal text-muted-foreground">{range}</p>
      </Card.Title>
      {#if annual && hasActivity}<Tabs.List
          aria-label="Členění grafu"
          class="max-sm:h-11! max-sm:w-full"
        >
          {#each tabs as tab}
            <Tabs.Trigger value={tab.id}>{tab.label}</Tabs.Trigger>
          {/each}
        </Tabs.List>{/if}
    </Card.Header>
    <Card.Content class="min-w-0">
      {#if !hasActivity}
        <div
          class="grid min-h-28 content-center justify-items-center gap-2 text-center text-muted-foreground"
        >
          <ChartColumn class="size-6" />
          <p>V tomto období nejsou žádné faktury ani úhrady.</p>
        </div>
      {:else if annual}
        {#each tabs as tab}
          <Tabs.Content
            value={tab.id}
            class="focus-visible:ring-ring/50 grid min-w-0 gap-5 rounded-md focus-visible:ring-[3px] focus-visible:ring-offset-4"
          >
            {#if period === tab.id}{@render chart(tab.label)}{/if}
          </Tabs.Content>
        {/each}
      {:else}
        {#key range}
          <div class="grid min-w-0 gap-5">{@render chart(interval)}</div>
        {/key}
      {/if}
    </Card.Content>
  </Tabs.Root>
</Card.Root>
