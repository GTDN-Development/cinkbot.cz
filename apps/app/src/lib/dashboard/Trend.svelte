<script lang="ts">
  import { ChartColumn } from "@lucide/svelte";
  import type { Dashboard } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import BillingChart from "./BillingChart.svelte";
  import * as Tabs from "@cinkbot/ui/tabs";
  import { amount, documents, months, payments, sum } from "./format.ts";

  let { data }: { data: Dashboard } = $props();
  const tabs = [
    { id: "months", label: "Měsíce" },
    { id: "quarters", label: "Čtvrtletí" },
    { id: "years", label: "Roky" },
  ];
  let period = $state("months");
  const year = $derived(data.today.slice(0, 4));
  const range = $derived(period === "years" ? data.years[0].period + "–" + year : year);
  const rows = $derived.by(() => {
    if (period === "years") return data.years;
    if (period === "quarters")
      return Array.from({ length: 4 }, (_, i) => ({
        period: i + 1 + ". čtvrtletí",
        ...sum(data.months.slice(i * 3, i * 3 + 3)),
      }));
    return data.months.map((row, i) => ({ ...row, period: months[i] }));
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
      label: "Uhrazeno",
      color: "bg-chart-2",
      value: total.receivedHalere,
      count: payments(total.paymentCount),
    },
  ]);
  const hasActivity = $derived(total.invoiceCount > 0 || total.paymentCount > 0);
</script>

<Card.Root
  size="sm"
  role="region"
  aria-labelledby="trend-title"
  class="min-w-0 sm:[--card-spacing:--spacing(5)]!"
>
  <Tabs.Root bind:value={period} class="min-w-0 gap-4">
    <Card.Header class="flex flex-wrap items-center justify-between gap-3">
      <Card.Title>
        <h2 id="trend-title" class="text-base font-semibold">
          Fakturace a úhrady <span class="font-normal text-muted-foreground">· {range}</span>
        </h2>
      </Card.Title>
      <Tabs.List aria-label="Období grafu" class="max-sm:h-11! max-sm:w-full">
        {#each tabs as tab}
          <Tabs.Trigger value={tab.id}>{tab.label}</Tabs.Trigger>
        {/each}
      </Tabs.List>
    </Card.Header>
    <Card.Content class="min-w-0">
      {#each tabs as tab}
        <Tabs.Content value={tab.id} class="grid min-w-0 gap-5">
          {#if period === tab.id}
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
              <BillingChart {rows} label={tab.label + " · " + range} />
            {:else}
              <div
                class="grid min-h-44 content-center justify-items-center gap-2 text-center text-muted-foreground"
              >
                <ChartColumn class="size-6" />
                <p>V tomto období zatím nejsou žádné vystavené faktury ani úhrady.</p>
              </div>
            {/if}
          {/if}
        </Tabs.Content>
      {/each}
    </Card.Content>
  </Tabs.Root>
</Card.Root>
