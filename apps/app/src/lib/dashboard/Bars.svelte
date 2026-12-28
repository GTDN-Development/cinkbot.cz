<script lang="ts">
  import * as Chart from "@cinkbot/ui/chart";
  import type { DashboardPeriod } from "@cinkbot/core/dashboard";
  import { BarChart } from "layerchart";
  import { amount, months, shortMonths } from "./format.ts";

  let {
    rows,
    invoicedOnly = false,
  }: {
    rows: (Pick<DashboardPeriod, "period" | "invoicedHalere"> & { receivedHalere?: string })[];
    invoicedOnly?: boolean;
  } = $props();
  const config = {
    invoiced: { label: "Vyfakturováno", color: "var(--chart-1)" },
    received: { label: "Přijaté úhrady", color: "var(--chart-2)" },
  } satisfies Chart.ChartConfig;
  const series = $derived(
    Object.entries(config)
      .filter(([key]) => !invoicedOnly || key === "invoiced")
      .map(([key, value]) => ({ key, ...value }))
  );
  const short = new Intl.NumberFormat("cs-CZ", {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  let width = $state(0);
  function label(name: string) {
    // Daily, multi-year and rolling ranges can have more ticks than the chart can fit.
    if (/^\d+\. \d+\.$/.test(name) || /^\d{4}$/.test(name) || / \d{4}$/.test(name)) {
      const capacity = Math.max(2, Math.floor((width - 60) / (/ \d{4}$/.test(name) ? 52 : 34)));
      const step = Math.ceil(rows.length / capacity);
      if (rows.findIndex((row) => row.period === name) % step) return "";
      if (/^\d+\. \d+\.$/.test(name)) return name.split(" ")[0];
      if (/ \d{4}$/.test(name))
        return shortMonths[months.indexOf(name.split(" ")[0])] + " " + name.slice(-2);
      return name;
    }
    const index = months.indexOf(name);
    if (index < 0) return width < 360 ? name.replace("čtvrtletí", "čtvrt.") : name;
    if (width < 460) return String(index + 1);
    return shortMonths[index];
  }

  // Only the geometry needs floating point values. Keep the originals for the tooltip.
  const values = $derived(
    rows.map((row) => ({
      ...row,
      invoiced: Number(row.invoicedHalere) / 100,
      received: Number(row.receivedHalere ?? "0") / 100,
    }))
  );
</script>

<div class="size-full" bind:clientWidth={width}>
  <Chart.Container {config} class="aspect-auto size-full" aria-hidden="true">
    <BarChart
      data={values}
      x="period"
      bandPadding={0.22}
      groupPadding={0.09}
      padding={{ left: 55, bottom: 25, top: 8, right: 4 }}
      {series}
      seriesLayout="group"
      grid={{ y: true, yTicks: 4 }}
      rule={false}
      props={{
        bars: { stroke: "none", strokeWidth: 0, rounded: "all" },
        highlight: { area: { fill: "none" } },
        xAxis: { format: (name) => label(name) },
        yAxis: { ticks: 4, format: (value) => short.format(value) },
      }}
    >
      {#snippet tooltip({ context })}
        <Chart.Tooltip>
          {#snippet formatter({ item, name })}
            {@const row = context.tooltip.data}
            {#if row}
              <span
                class="size-2.5 rounded-xs"
                style:background={item.key === "invoiced"
                  ? config.invoiced.color
                  : config.received.color}
              ></span>
              <span class="text-muted-foreground">{name}</span>
              <span class="ml-auto pl-2 font-semibold tabular-nums">
                {amount(item.key === "invoiced" ? row.invoicedHalere : (row.receivedHalere ?? "0"))}
              </span>
            {/if}
          {/snippet}
        </Chart.Tooltip>
      {/snippet}
    </BarChart>
  </Chart.Container>
</div>
